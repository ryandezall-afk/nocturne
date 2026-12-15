import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatNumberRanges,
  groupAndMergeSearchResults,
  parseSeriesTitle,
  stripTitleNoise,
} from './searchGrouping';
import type { DiscoverItem, FileFormat, SourceTier } from '../types/nocturne';

function makeItem(
  overrides: Partial<DiscoverItem> & { id: string; title: string; sourceId: string; sourceName: string }
): DiscoverItem {
  const format: FileFormat = overrides.format ?? 'EPUB';
  const sourceTier: SourceTier = overrides.sourceTier ?? 'direct';
  return {
    id: overrides.id,
    title: overrides.title,
    author: overrides.author ?? 'James S. A. Corey',
    kind: overrides.kind ?? 'book',
    format,
    sizeLabel: overrides.sizeLabel ?? '2.1 MB',
    sizeMb: overrides.sizeMb ?? 2.1,
    sourceId: overrides.sourceId,
    sourceName: overrides.sourceName,
    sourceTier,
    sourcesCount: 1,
    seeds: overrides.seeds ?? 0,
    coverTheme: 'expanse',
    coverImageUrl: overrides.coverImageUrl,
    downloadUrl: overrides.downloadUrl ?? `https://example.com/${overrides.id}.epub`,
    mangadexMangaId: overrides.mangadexMangaId,
    synopsis: overrides.synopsis ?? 'Test synopsis.',
    volumeCount: overrides.volumeCount,
    year: overrides.year ?? 2011,
    releases: overrides.releases ?? [
      {
        id: `rel-${overrides.id}`,
        sourceId: overrides.sourceId,
        sourceName: overrides.sourceName,
        sourceTier,
        format,
        sizeLabel: overrides.sizeLabel ?? '2.1 MB',
        sizeMb: overrides.sizeMb ?? 2.1,
        isDirect: sourceTier === 'direct',
        vpnProtected: sourceTier === 'server',
        downloadUrl: overrides.downloadUrl ?? `https://example.com/${overrides.id}.epub`,
      },
    ],
  };
}

test('stripTitleNoise & parseSeriesTitle strip format noise and extract volume/book numbers', () => {
  assert.equal(stripTitleNoise('The Expanse Book 1 [EPUB] (Unabridged)'), 'The Expanse Book 1');

  const p1 = parseSeriesTitle('The Expanse Book 1 [EPUB]');
  assert.equal(p1.seriesKey, 'the expanse');
  assert.equal(p1.number, 1);

  const p2 = parseSeriesTitle('The Expanse, Vol. 3 (Official)');
  assert.equal(p2.seriesKey, 'the expanse');
  assert.equal(p2.number, 3);

  const p3 = parseSeriesTitle('Solo Leveling Ch. 1-185 [HD]');
  assert.equal(p3.seriesKey, 'solo leveling');
  assert.equal(p3.number, 1);
  assert.equal(p3.rangeEnd, 185);
});

test('multi-book series grouping collapses Book 1, Book 2, Vol. 3 into ONE Series card', () => {
  const bucket: DiscoverItem[] = [
    makeItem({
      id: 'exp-1',
      title: 'The Expanse Book 1 [EPUB]',
      sourceId: 'openlibrary',
      sourceName: 'Open Library',
    }),
    makeItem({
      id: 'exp-2',
      title: 'The Expanse Book 2 (Unabridged)',
      sourceId: 'openlibrary',
      sourceName: 'Open Library',
    }),
    makeItem({
      id: 'exp-3',
      title: 'The Expanse Vol. 3',
      sourceId: 'openlibrary',
      sourceName: 'Open Library',
    }),
  ];

  const grouped = groupAndMergeSearchResults([bucket], 'the expanse');
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].isSeriesGroup, true);
  assert.equal(grouped[0].kind, 'series');
  assert.equal(grouped[0].bestItemCount, 3);
  assert.equal(grouped[0].sourceBreakdowns?.length, 1);
  assert.equal(grouped[0].sourceBreakdowns?.[0].itemCount, 3);
  assert.equal(grouped[0].sourceBreakdowns?.[0].items.length, 3);
});

test('same-author franchise grouping collapses Dune, Dune Messiah, Children of Dune into ONE Series card', () => {
  const bucket: DiscoverItem[] = [
    makeItem({
      id: 'dune-1',
      title: 'Dune',
      author: 'Frank Herbert',
      sourceId: 'openlibrary',
      sourceName: 'Open Library',
      year: 1965,
    }),
    makeItem({
      id: 'dune-2',
      title: 'Dune Messiah',
      author: 'Frank Herbert',
      sourceId: 'openlibrary',
      sourceName: 'Open Library',
      year: 1969,
    }),
    makeItem({
      id: 'dune-3',
      title: 'Children of Dune',
      author: 'Frank Herbert',
      sourceId: 'openlibrary',
      sourceName: 'Open Library',
      year: 1976,
    }),
  ];

  const grouped = groupAndMergeSearchResults([bucket], 'dune');
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].isSeriesGroup, true);
  assert.equal(grouped[0].bestItemCount, 3);
  assert.equal(grouped[0].totalCountLabel, '3 Books');
});

test('cross-source merging collapses 3 sources into ONE card with accurate per-source counts and ranges', () => {
  const gutenbergBucket: DiscoverItem[] = [1, 2, 3, 4, 5, 6].map((n) =>
    makeItem({
      id: `gut-sh-${n}`,
      title: `Sherlock Holmes Book ${n}`,
      author: 'Arthur Conan Doyle',
      sourceId: 'gutenberg',
      sourceName: 'Project Gutenberg',
    })
  );

  const openLibraryBucket: DiscoverItem[] = [1, 2, 4, 5].map((n) =>
    makeItem({
      id: `ol-sh-${n}`,
      title: `Sherlock Holmes Book ${n} [EPUB]`,
      author: 'Arthur Conan Doyle',
      sourceId: 'openlibrary',
      sourceName: 'Open Library',
    })
  );

  const standardEbooksBucket: DiscoverItem[] = [1, 2, 3].map((n) =>
    makeItem({
      id: `se-sh-${n}`,
      title: `Sherlock Holmes #${n}`,
      author: 'Arthur Conan Doyle',
      sourceId: 'standard-ebooks',
      sourceName: 'Standard Ebooks (OPDS)',
    })
  );

  const grouped = groupAndMergeSearchResults(
    [gutenbergBucket, openLibraryBucket, standardEbooksBucket],
    'sherlock holmes'
  );

  assert.equal(grouped.length, 1);
  const card = grouped[0];
  assert.equal(card.sourcesCount, 3);
  assert.equal(card.bestItemCount, 6);
  assert.equal(card.totalCountLabel, '6 Books');

  const breakdowns = card.sourceBreakdowns ?? [];
  assert.equal(breakdowns.length, 3);

  // Sorted by completeness descending: Gutenberg (6) -> Open Library (4) -> Standard Ebooks (3)
  assert.equal(breakdowns[0].sourceId, 'gutenberg');
  assert.equal(breakdowns[0].itemCount, 6);
  assert.equal(breakdowns[0].coverageLabel, '6 Books (Books 1–6)');

  assert.equal(breakdowns[1].sourceId, 'openlibrary');
  assert.equal(breakdowns[1].itemCount, 4);
  assert.equal(breakdowns[1].coverageLabel, '4 Books (Books 1, 2, 4, 5)');

  assert.equal(breakdowns[2].sourceId, 'standard-ebooks');
  assert.equal(breakdowns[2].itemCount, 3);
  assert.equal(breakdowns[2].protocolBadge, 'OPDS');
  assert.equal(breakdowns[2].coverageLabel, '3 Books (Books 1–3)');
});

test('cover inheritance picks valid cover from Source B when Source A lacks a cover', () => {
  const sourceA: DiscoverItem[] = [
    makeItem({
      id: 'src-a-1',
      title: 'Foundation Book 1',
      author: 'Isaac Asimov',
      sourceId: 'gutenberg',
      sourceName: 'Project Gutenberg',
      coverImageUrl: undefined,
    }),
  ];

  const sourceB: DiscoverItem[] = [
    makeItem({
      id: 'src-b-1',
      title: 'Foundation Book 1 [EPUB]',
      author: 'Isaac Asimov',
      sourceId: 'openlibrary',
      sourceName: 'Open Library',
      coverImageUrl: 'https://covers.openlibrary.org/b/id/987654-M.jpg',
    }),
  ];

  const grouped = groupAndMergeSearchResults([sourceA, sourceB], 'foundation');
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].coverImageUrl, 'https://covers.openlibrary.org/b/id/987654-M.jpg');
});

test('formatNumberRanges handles consecutive and gapped sequences cleanly', () => {
  assert.equal(formatNumberRanges([1, 2, 3, 4, 5, 6], 'books'), 'Books 1–6');
  assert.equal(formatNumberRanges([1, 2, 4, 5], 'books'), 'Books 1, 2, 4, 5');
  assert.equal(formatNumberRanges([1, 2, 3, 5, 6, 7], 'books'), 'Books 1–3, 5–7');
  assert.equal(formatNumberRanges([1, 2, 3, 4, 5], 'chapters'), 'Ch. 1–5');
});

test('search relevance drops unrelated noise & junk and keeps distinct manga separate', () => {
  const mangaBucket: DiscoverItem[] = [
    makeItem({
      id: 'md-1',
      title: 'Berserk',
      author: 'Kentaro Miura',
      kind: 'manga',
      format: 'CBZ',
      sourceId: 'mangadex',
      sourceName: 'MangaDex',
      mangadexMangaId: 'md-berserk',
    }),
    makeItem({
      id: 'md-2',
      title: 'Berserk of Gluttony',
      author: 'Kentaro Miura',
      kind: 'manga',
      format: 'CBZ',
      sourceId: 'mangadex',
      sourceName: 'MangaDex',
      mangadexMangaId: 'md-berserk-gluttony',
    }),
  ];

  const noiseBucket: DiscoverItem[] = [
    makeItem({
      id: 'gut-noise-1',
      title: 'The Complete History of Ancient Pottery',
      author: 'Random Historian',
      sourceId: 'gutenberg',
      sourceName: 'Project Gutenberg',
    }),
    makeItem({
      id: 'ol-junk-1',
      title: 'Study Guide: Berserk Analysis',
      author: 'Test Prep',
      sourceId: 'openlibrary',
      sourceName: 'Open Library',
    }),
  ];

  const grouped = groupAndMergeSearchResults([mangaBucket, noiseBucket], 'berserk');
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].title, 'Berserk');
  assert.equal(grouped[1].title, 'Berserk of Gluttony');
});
