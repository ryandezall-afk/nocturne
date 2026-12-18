import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  DiscoverItem,
  LibraryBook,
  ResolvedSourceEntry,
  SeriesChapterEntry,
  SmartRoutingRules,
  SourceCoverageItem,
  SourceReleaseOption,
} from '../types/nocturne';
import {
  markChaptersDownloaded,
  markChaptersRemovedOffline,
} from './librarySync';
import {
  buildSmartImportedLibraryBook,
  detectMissingChapters,
  smartCompleteSeriesChapters,
  sourceEntryToSeriesChapters,
} from './seriesCompletion';
import { evaluateResolvedSources } from './smartPick';

const DEFAULT_RULES: SmartRoutingRules = {
  preferredBookFormat: 'EPUB',
  preferredAudioFormat: 'M4B',
  connectedPreference: 'server-torrents',
  minTorrentSeeds: 5,
};

function makeResolvedSource(
  sourceId: string,
  sourceName: string,
  chapterNumbers: number[],
  opts: { matchedTitle?: string; extras?: number[]; duplicates?: number[] } = {}
): ResolvedSourceEntry {
  const release: SourceReleaseOption = {
    id: `rel-${sourceId}`,
    sourceId,
    sourceName,
    sourceTier: 'direct',
    format: 'CBZ',
    sizeLabel: '16 MB',
    sizeMb: 16,
    isDirect: true,
    downloadUrl: `https://example.com/${sourceId}/series`,
  };

  const dummyDiscover: DiscoverItem = {
    id: `item-${sourceId}`,
    title: 'Solo Leveling',
    author: 'Chugong',
    kind: 'manga',
    format: 'CBZ',
    sizeLabel: '16 MB',
    sizeMb: 16,
    sourceId,
    sourceName,
    sourceTier: 'direct',
    sourcesCount: 1,
    seeds: 0,
    coverTheme: 'akira',
    synopsis: 'Test series',
    year: 2018,
    releases: [release],
  };

  const allNums = [
    ...chapterNumbers,
    ...(opts.duplicates ?? []),
    ...(opts.extras ?? []),
  ];

  const items: SourceCoverageItem[] = allNums.map((num, idx) => ({
    id: `${sourceId}-ch-${num}-${idx}`,
    title: `Chapter ${num}`,
    number: num,
    numberLabel: `Ch. ${num}`,
    format: 'CBZ',
    sizeLabel: '16 MB',
    sizeMb: 16,
    release: {
      ...release,
      id: `rel-${sourceId}-${num}-${idx}`,
      downloadUrl: `https://example.com/${sourceId}/ch-${num}`,
      mangadexChapterId: sourceId === 'mangadex' ? `md-${num}-${idx}` : undefined,
    },
    discoverItem: dummyDiscover,
  }));

  return {
    sourceId,
    sourceName,
    sourceTier: 'direct',
    protocolBadge: 'Direct',
    matchedTitle: opts.matchedTitle ?? 'Solo Leveling',
    hasActiveContent: true,
    itemCount: items.length,
    unit: 'chapters',
    coverageLabel: `${items.length} Ch.`,
    bestFormat: 'CBZ',
    items,
    bestRelease: release,
    chaptersLoaded: true,
    latencyMs: 100,
  };
}

test('selective chapter download state marks only downloaded subset Offline while keeping others Online', () => {
  const primary = makeResolvedSource('mangadex', 'MangaDex', [1, 2, 3, 4, 5]);
  const seriesChapters = sourceEntryToSeriesChapters(primary);

  const book: LibraryBook = buildSmartImportedLibraryBook({
    item: primary.items[0].discoverItem,
    primarySource: primary,
    mergedChapters: seriesChapters,
    officialTotalChapters: 5,
  });

  // Starts completely ☁️ Online (0 MB)
  assert.equal(book.storageMode, 'stream');
  assert.equal(book.cachedLocally, false);
  assert.deepEqual(book.downloadedChapterIds, []);

  // Download only chapters 2 and 4
  const ch2Id = seriesChapters[1].id;
  const ch4Id = seriesChapters[3].id;
  const partial = markChaptersDownloaded(book, [
    { chapterId: ch2Id, sizeBytes: 12_000_000 },
    { chapterId: ch4Id, sizeBytes: 14_000_000 },
  ]);

  assert.deepEqual(partial.downloadedChapterIds, [ch2Id, ch4Id]);
  assert.equal(partial.seriesChapters?.[0].offlineDownloaded, false);
  assert.equal(partial.seriesChapters?.[1].offlineDownloaded, true);
  assert.equal(partial.seriesChapters?.[2].offlineDownloaded, false);
  assert.equal(partial.seriesChapters?.[3].offlineDownloaded, true);
  assert.equal(partial.seriesChapters?.[4].offlineDownloaded, false);
  // Book itself remains partial/stream until all chapters are offline
  assert.equal(partial.storageMode, 'stream');

  // Removing ch2 offline keeps ch4 offline and ch2 online in Library
  const afterRemove = markChaptersRemovedOffline(partial, [ch2Id]);
  assert.deepEqual(afterRemove.downloadedChapterIds, [ch4Id]);
  assert.equal(afterRemove.seriesChapters?.[1].offlineDownloaded, false);
  assert.equal(afterRemove.seriesChapters?.[3].offlineDownloaded, true);
});

test('detectMissingChapters accurately identifies both trailing gaps (186-200) and internal gaps (12-14)', () => {
  // Chapters 1..11 and 15..185 (missing internal 12, 13, 14 and trailing 186..200)
  const presentNums = [
    ...Array.from({ length: 11 }, (_, i) => i + 1),
    ...Array.from({ length: 171 }, (_, i) => i + 15),
  ];
  const primaryChapters: SeriesChapterEntry[] = presentNums.map((n) => ({
    id: `md-${n}`,
    title: `Chapter ${n}`,
    chapterNumber: n,
    numberLabel: `Ch. ${n}`,
    sourceId: 'mangadex',
    sourceName: 'MangaDex',
  }));

  const report = detectMissingChapters({
    primaryChapters,
    officialTotalChapters: 200,
  });

  assert.equal(report.targetTotalChapters, 200);
  assert.equal(report.coveredCount, 182);
  assert.equal(report.missingCount, 18);
  assert.deepEqual(report.missingNumbers.slice(0, 3), [12, 13, 14]);
  assert.deepEqual(report.missingNumbers.slice(3), Array.from({ length: 15 }, (_, i) => i + 186));
  assert.match(report.rangeSummary, /12–14/);
  assert.match(report.rangeSummary, /186–200/);
});

test('smartCompleteSeriesChapters preserves primary chapters without duplicates, fills gaps from highest-ranked secondary sources, and sorts naturally', () => {
  // Primary (MangaDex): clean Ch. 1..10 and 15..20 (missing internal 11..14 and trailing 21..25)
  const primary = makeResolvedSource('mangadex', 'MangaDex', [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 16, 17, 18, 19, 20,
  ]);
  // Clean secondary (Weeb Central): has 1..23 (covers 11..14 and 21..23 cleanly)
  const weebCentral = makeResolvedSource(
    'weebcentral',
    'Weeb Central',
    Array.from({ length: 23 }, (_, i) => i + 1)
  );
  // Messier secondary (MangaBat): has 1..25 (covers 24..25 as well, plus duplicates)
  const mangaBat = makeResolvedSource(
    'mangabat',
    'MangaBat',
    Array.from({ length: 25 }, (_, i) => i + 1),
    { duplicates: [1, 2, 3, 4] }
  );

  const allSources = [primary, weebCentral, mangaBat];
  const smartPickResult = evaluateResolvedSources(allSources, {
    rules: DEFAULT_RULES,
    isConnected: false,
    itemKind: 'manga',
    item: {
      title: 'Solo Leveling',
      kind: 'manga',
      totalChapters: 25,
      officialChapterCount: 25,
      officialCountVerified: true,
    },
  });

  const primaryChapters = sourceEntryToSeriesChapters(primary);
  const missing = detectMissingChapters({
    primaryChapters,
    officialTotalChapters: 25,
    allResolvedSources: allSources,
    smartPickResult,
  });

  assert.deepEqual(missing.missingNumbers, [11, 12, 13, 14, 21, 22, 23, 24, 25]);

  const completed = smartCompleteSeriesChapters({
    primaryChapters,
    primarySourceId: 'mangadex',
    missingNumbers: missing.missingNumbers,
    secondarySources: allSources,
    smartPickResult,
  });

  // Total merged = 25 unique chapters, sorted 1..25 with zero duplicates
  assert.equal(completed.mergedChapters.length, 25);
  assert.deepEqual(
    completed.mergedChapters.map((c) => c.chapterNumber),
    Array.from({ length: 25 }, (_, i) => i + 1)
  );
  assert.deepEqual(completed.stillMissingNumbers, []);

  // All 16 primary chapters remain attributed to MangaDex (never overwritten)
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 16, 17, 18, 19, 20]) {
    const ch = completed.mergedChapters.find((c) => c.chapterNumber === n);
    assert.equal(ch?.sourceId, 'mangadex');
  }

  // Gaps 11..14 and 21..23 filled from cleaner Weeb Central; remaining 24..25 filled from MangaBat
  for (const n of [11, 12, 13, 14, 21, 22, 23]) {
    const ch = completed.mergedChapters.find((c) => c.chapterNumber === n);
    assert.equal(ch?.sourceId, 'weebcentral');
  }
  for (const n of [24, 25]) {
    const ch = completed.mergedChapters.find((c) => c.chapterNumber === n);
    assert.equal(ch?.sourceId, 'mangabat');
  }

  assert.match(completed.summaryText, /Added 9 missing chapters/);
  assert.match(completed.summaryText, /Weeb Central/);
  assert.match(completed.summaryText, /MangaBat/);
});
