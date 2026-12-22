import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  DiscoverItem,
  ResolvedSourceEntry,
  SmartRoutingRules,
  SourceCoverageItem,
  SourceReleaseOption,
} from '../types/nocturne';
import {
  attachBookMatches,
  classifySourceItems,
  dedupeSeriesBookItems,
  evaluateResolvedSources,
  pickSmartSource,
  sortResolvedSources,
} from './sourceResolver';

function makeEntry(
  sourceId: string,
  sourceName: string,
  itemCount: number,
  opts: {
    tier?: 'direct' | 'server';
    format?: 'CBZ' | 'EPUB' | 'M4B' | 'MP3' | 'PDF';
    seeds?: number;
    latencyMs?: number;
  } = {}
): ResolvedSourceEntry {
  const tier = opts.tier ?? 'direct';
  const format = opts.format ?? 'CBZ';
  const release: SourceReleaseOption = {
    id: `rel-${sourceId}`,
    sourceId,
    sourceName,
    sourceTier: tier,
    format,
    sizeLabel: '20 MB',
    sizeMb: 20,
    isDirect: tier === 'direct',
    vpnProtected: tier === 'server',
    seeds: opts.seeds,
  };
  const dummyItem: DiscoverItem = {
    id: `item-${sourceId}`,
    title: 'Solo Leveling',
    author: 'Chugong',
    kind: format === 'CBZ' ? 'manga' : format === 'M4B' ? 'audiobook' : 'book',
    format,
    sizeLabel: '20 MB',
    sizeMb: 20,
    sourceId,
    sourceName,
    sourceTier: tier,
    sourcesCount: 1,
    seeds: opts.seeds ?? 0,
    coverTheme: 'akira',
    synopsis: 'Test',
    year: 2018,
    releases: [release],
  };

  return {
    sourceId,
    sourceName,
    sourceTier: tier,
    protocolBadge: tier === 'server' ? 'VPN Torrent' : 'Direct',
    itemCount,
    unit: 'chapters',
    coverageLabel: `${itemCount} Chapters`,
    bestFormat: format,
    items: [
      {
        id: `cov-${sourceId}-1`,
        title: 'Chapter 1',
        number: 1,
        numberLabel: 'Ch. 1',
        format,
        sizeLabel: '20 MB',
        sizeMb: 20,
        release,
        discoverItem: dummyItem,
      },
    ],
    bestRelease: release,
    chaptersLoaded: true,
    latencyMs: opts.latencyMs ?? 120,
  };
}

const DEFAULT_RULES: SmartRoutingRules = {
  preferredBookFormat: 'EPUB',
  preferredAudioFormat: 'M4B',
  connectedPreference: 'server-torrents',
  minTorrentSeeds: 5,
};

test('sortResolvedSources orders platforms by most chapters/books first', () => {
  const entries = [
    makeEntry('mangadex', 'MangaDex', 24),
    makeEntry('weebcentral', 'Weeb Central', 200),
    makeEntry('mangapill', 'MangaPill', 180),
  ];

  const sorted = sortResolvedSources(entries);
  assert.deepEqual(
    sorted.map((s) => s.sourceId),
    ['weebcentral', 'mangapill', 'mangadex']
  );
});

test('pickSmartSource picks most complete direct source in standalone mode', () => {
  const entries = [
    makeEntry('mangadex', 'MangaDex', 24, { tier: 'direct' }),
    makeEntry('weebcentral', 'Weeb Central', 200, { tier: 'direct' }),
    makeEntry('prowlarr-server', 'Prowlarr', 200, { tier: 'server', seeds: 50 }),
  ];

  const pick = pickSmartSource(entries, DEFAULT_RULES, false, 'manga');
  assert.equal(pick?.sourceId, 'weebcentral');
});

test('pickSmartSource respects server-torrents preference and minTorrentSeeds when connected', () => {
  const entries = [
    makeEntry('open-library', 'Open Library', 1, { tier: 'direct', format: 'EPUB' }),
    makeEntry('prowlarr-low', 'Prowlarr Low', 1, { tier: 'server', format: 'EPUB', seeds: 1 }),
    makeEntry('prowlarr-healthy', 'Prowlarr Healthy', 1, { tier: 'server', format: 'EPUB', seeds: 42 }),
  ];

  const pick = pickSmartSource(entries, DEFAULT_RULES, true, 'book');
  assert.equal(pick?.sourceId, 'prowlarr-healthy');
});

function makeChapterItems(
  sourceId: string,
  specs: Array<{ number?: number; numberLabel?: string; title?: string; sizeMb?: number }>,
  release: SourceReleaseOption,
  dummyItem: DiscoverItem
): SourceCoverageItem[] {
  return specs.map((s, idx) => ({
    id: `${sourceId}-item-${idx + 1}`,
    title: s.title ?? `Chapter ${s.number ?? idx + 1}`,
    number: s.number,
    numberLabel: s.numberLabel ?? (s.number !== undefined ? `Ch. ${s.number}` : undefined),
    format: release.format,
    sizeLabel: `${s.sizeMb ?? 15} MB`,
    sizeMb: s.sizeMb ?? 15,
    release,
    discoverItem: dummyItem,
  }));
}

function makeCleanRangeEntry(
  sourceId: string,
  sourceName: string,
  chapterNumbers: number[],
  opts: {
    tier?: 'direct' | 'server';
    format?: 'CBZ' | 'EPUB' | 'M4B' | 'MP3' | 'PDF';
    matchedTitle?: string;
    unit?: 'chapters' | 'books' | 'volumes';
    seeds?: number;
  } = {}
): ResolvedSourceEntry {
  const base = makeEntry(sourceId, sourceName, chapterNumbers.length, opts);
  const unit = opts.unit ?? 'chapters';
  const items = makeChapterItems(
    sourceId,
    chapterNumbers.map((n) => ({
      number: n,
      numberLabel: unit === 'books' ? `Book ${n}` : `Ch. ${n}`,
      title: unit === 'books' ? `Book ${n}` : `Chapter ${n}`,
    })),
    base.bestRelease,
    base.items[0].discoverItem
  );
  return {
    ...base,
    matchedTitle: opts.matchedTitle,
    unit,
    itemCount: items.length,
    items,
  };
}

test('pickSmartSource prefers M4B over MP3 for audiobooks', () => {
  const entries = [
    makeEntry('librivox', 'LibriVox', 1, { tier: 'direct', format: 'MP3' }),
    makeEntry('ia-audio', 'Internet Archive Audio', 1, { tier: 'direct', format: 'M4B' }),
  ];

  const pick = pickSmartSource(entries, DEFAULT_RULES, false, 'audiobook');
  assert.equal(pick?.sourceId, 'ia-audio');
});

test('evaluateResolvedSources prefers clean official match over bloated/duplicated/split source with higher raw itemCount', () => {
  const officialItem: DiscoverItem = {
    id: 'al-solo',
    title: 'Solo Leveling',
    author: 'Chugong',
    kind: 'manga',
    format: 'CBZ',
    sizeLabel: 'Catalog',
    sizeMb: 0,
    sourceId: 'catalog-anilist',
    sourceName: 'AniList',
    sourceTier: 'direct',
    sourcesCount: 0,
    seeds: 0,
    coverTheme: 'akira',
    synopsis: 'Official Solo Leveling.',
    year: 2018,
    releases: [],
    status: 'Finished',
    totalChapters: 180,
    officialChapterCount: 180,
    officialCountSource: 'anilist',
    officialCountVerified: true,
  };

  const cleanNums = Array.from({ length: 180 }, (_, i) => i + 1);
  const cleanSource = makeCleanRangeEntry('weebcentral', 'Weeb Central', cleanNums, {
    matchedTitle: 'Solo Leveling',
  });

  // Messy source: 180 main + 15 duplicate uploads + 12 split parts + 8 .5 extras = 215 raw items
  const messyBase = makeEntry('messy-mirror', 'Messy Mirror', 215, { tier: 'direct', format: 'CBZ' });
  const messySpecs: Array<{ number?: number; numberLabel?: string; title?: string }> = [];
  for (let i = 1; i <= 180; i += 1) {
    messySpecs.push({ number: i, numberLabel: `Ch. ${i}`, title: `Chapter ${i}` });
  }
  for (let i = 1; i <= 15; i += 1) {
    messySpecs.push({ number: i, numberLabel: `Ch. ${i}`, title: `Chapter ${i} (Alt)` });
  }
  for (let i = 20; i <= 23; i += 1) {
    messySpecs.push({ number: i + 0.1, numberLabel: `Ch. ${i}.1`, title: `Chapter ${i}.1` });
    messySpecs.push({ number: i + 0.2, numberLabel: `Ch. ${i}.2`, title: `Chapter ${i}.2` });
    messySpecs.push({ number: i + 0.3, numberLabel: `Ch. ${i}.3`, title: `Chapter ${i}.3` });
  }
  for (let i = 1; i <= 8; i += 1) {
    messySpecs.push({ number: i + 0.5, numberLabel: `Ch. ${i}.5`, title: `Chapter ${i}.5 Extra` });
  }
  const messySource: ResolvedSourceEntry = {
    ...messyBase,
    matchedTitle: 'Solo Leveling',
    itemCount: messySpecs.length,
    items: makeChapterItems('messy-mirror', messySpecs, messyBase.bestRelease, messyBase.items[0].discoverItem),
  };

  const result = evaluateResolvedSources([messySource, cleanSource], {
    rules: DEFAULT_RULES,
    isConnected: false,
    itemKind: 'manga',
    item: officialItem,
  });

  assert.equal(result.winner?.sourceId, 'weebcentral');
  assert.equal(result.officialTargetCount, 180);

  const cleanEval = result.evaluationsBySourceId['weebcentral'];
  assert.ok(cleanEval.reasonBadges.some((b) => b.label.includes('Matches official 180 ch')));
  assert.ok(cleanEval.reasonBadges.some((b) => b.label === 'Clean numbering'));

  const messyEval = result.evaluationsBySourceId['messy-mirror'];
  assert.equal(messyEval.health.duplicateCount, 15);
  assert.equal(messyEval.health.splitPartCount, 12);
  assert.equal(messyEval.health.extraCount, 8);
  assert.ok(messyEval.warnings.some((w) => w.includes('+35 over official')));
  assert.ok(messyEval.warnings.some((w) => w.includes('duplicate')));
  assert.ok(messyEval.warnings.some((w) => w.includes('Split chapters')));
});

test('evaluateResolvedSources prefers clean 95% source over broken/duplicated 120% source', () => {
  const officialItem = {
    title: 'Test Manga',
    kind: 'manga' as const,
    status: 'Finished',
    totalChapters: 100,
    officialChapterCount: 100,
    officialCountVerified: true,
  };

  const clean95 = makeCleanRangeEntry(
    'clean-95',
    'Clean 95%',
    Array.from({ length: 95 }, (_, i) => i + 1)
  );

  const brokenBase = makeEntry('broken-120', 'Broken 120%', 120);
  const brokenSpecs: Array<{ number?: number; title?: string }> = [];
  for (let i = 1; i <= 100; i += 1) brokenSpecs.push({ number: i, title: `Chapter ${i}` });
  for (let i = 1; i <= 14; i += 1) brokenSpecs.push({ number: i, title: `Chapter ${i} dup` });
  for (let i = 10; i <= 12; i += 1) {
    brokenSpecs.push({ number: i + 0.1, title: `Chapter ${i}.1` });
    brokenSpecs.push({ number: i + 0.2, title: `Chapter ${i}.2` });
  }
  const broken120: ResolvedSourceEntry = {
    ...brokenBase,
    itemCount: brokenSpecs.length,
    items: makeChapterItems('broken-120', brokenSpecs, brokenBase.bestRelease, brokenBase.items[0].discoverItem),
  };

  const result = evaluateResolvedSources([broken120, clean95], {
    rules: DEFAULT_RULES,
    isConnected: false,
    itemKind: 'manga',
    item: officialItem,
  });

  assert.equal(result.winner?.sourceId, 'clean-95');
});

test('evaluateResolvedSources penalizes spinoff/anthology/novel mismatch below main series', () => {
  const targetItem = {
    title: 'Solo Leveling',
    kind: 'manga' as const,
    isLightNovel: false,
    status: 'Finished',
    totalChapters: 180,
    officialChapterCount: 180,
    officialCountVerified: true,
  };

  const mainSource = makeCleanRangeEntry(
    'mangapill',
    'MangaPill',
    Array.from({ length: 179 }, (_, i) => i + 1),
    { matchedTitle: 'Solo Leveling' }
  );
  const anthologySource = makeCleanRangeEntry(
    'spinoff-mirror',
    'Spinoff Mirror',
    Array.from({ length: 270 }, (_, i) => i + 1),
    { matchedTitle: 'Solo Leveling Light Novel Anthology' }
  );

  const result = evaluateResolvedSources([anthologySource, mainSource], {
    rules: DEFAULT_RULES,
    isConnected: false,
    itemKind: 'manga',
    item: targetItem,
  });

  assert.equal(result.winner?.sourceId, 'mangapill');
  const badEval = result.evaluationsBySourceId['spinoff-mirror'];
  assert.equal(badEval.health.isSpinoffOrAnthologyMismatch, true);
  assert.ok(badEval.reasonBadges.some((b) => b.tone === 'danger' && b.label.includes('Anthology / Novel mismatch')));
});

test('evaluateResolvedSources prefers complete source over incomplete source with gaps', () => {
  const targetItem = {
    title: 'Short Manga',
    kind: 'manga' as const,
    status: 'Finished',
    totalChapters: 20,
    officialChapterCount: 20,
    officialCountVerified: true,
  };

  const complete = makeCleanRangeEntry(
    'complete-src',
    'Complete Source',
    Array.from({ length: 20 }, (_, i) => i + 1)
  );
  // Missing chapters 5, 6, 12, 18, 19, 20
  const incomplete = makeCleanRangeEntry(
    'incomplete-src',
    'Incomplete Source',
    [1, 2, 3, 4, 7, 8, 9, 10, 11, 13, 14, 15, 16, 17]
  );

  const result = evaluateResolvedSources([incomplete, complete], {
    rules: DEFAULT_RULES,
    isConnected: false,
    itemKind: 'manga',
    item: targetItem,
  });

  assert.equal(result.winner?.sourceId, 'complete-src');
  const incEval = result.evaluationsBySourceId['incomplete-src'];
  assert.equal(incEval.health.missingCount, 6);
  assert.equal(incEval.health.gapCount, 3);
  assert.ok(incEval.warnings.some((w) => w.includes('Missing 6 ch')));
  assert.ok(incEval.warnings.some((w) => w.includes('Numbering gaps detected')));
});

test('classifySourceItems labels main, duplicate, split parts, extras, and spinoffs accurately', () => {
  const base = makeEntry('messy', 'Messy Source', 9);
  const items = makeChapterItems(
    'messy',
    [
      { number: 1, numberLabel: 'Ch. 1', title: 'Chapter 1: Awakening', sizeMb: 18 },
      { number: 2, numberLabel: 'Ch. 2', title: 'Chapter 2: The Gate Opens', sizeMb: 20 },
      { number: 2, numberLabel: 'Ch. 2', title: 'Ch. 2', sizeMb: 12 },
      { number: 3.1, numberLabel: 'Ch. 3.1', title: 'Chapter 3.1' },
      { number: 3.2, numberLabel: 'Ch. 3.2', title: 'Chapter 3.2' },
      { number: 3.3, numberLabel: 'Ch. 3.3', title: 'Chapter 3.3' },
      { number: 4.5, numberLabel: 'Ch. 4.5', title: 'Chapter 4.5: Omake Special' },
      { number: 5, numberLabel: 'Ch. 5', title: 'Chapter 5: Dungeon' },
      { number: 5.1, numberLabel: 'Ch. 5.1', title: 'Chapter 5.1' },
      { number: 6, numberLabel: 'Ch. 6', title: 'Side Story: Author Note & Hiatus Notice' },
    ],
    base.bestRelease,
    base.items[0].discoverItem
  );

  const cls = classifySourceItems(items, { unit: 'chapters', seriesTitle: 'Solo Leveling' });

  // Ch. 1 -> main
  assert.equal(cls[items[0].id].role, 'main');
  assert.equal(cls[items[0].id].skipRecommended, false);
  assert.equal(cls[items[0].id].label, 'Main Ch. 1');

  // Ch. 2 -> first (descriptive + larger) is main, second is duplicate
  assert.equal(cls[items[1].id].role, 'main');
  assert.equal(cls[items[2].id].role, 'duplicate');
  assert.equal(cls[items[2].id].skipRecommended, true);
  assert.match(cls[items[2].id].label, /Duplicate of Ch\. 2 — safe to skip/);

  // Ch. 3.1, 3.2, 3.3 -> split-part, NOT skippable because no whole Ch. 3 exists
  assert.equal(cls[items[3].id].role, 'split-part');
  assert.equal(cls[items[3].id].partIndex, 1);
  assert.equal(cls[items[3].id].partTotal, 3);
  assert.equal(cls[items[3].id].skipRecommended, false);

  assert.equal(cls[items[4].id].role, 'split-part');
  assert.equal(cls[items[4].id].partIndex, 2);
  assert.equal(cls[items[4].id].partTotal, 3);
  assert.match(cls[items[4].id].label, /Part 2 of Ch\. 3 \(split release\)/);

  // Ch. 4.5 -> extra, skippable
  assert.equal(cls[items[6].id].role, 'extra');
  assert.equal(cls[items[6].id].skipRecommended, true);
  assert.match(cls[items[6].id].label, /Bonus \/ \.5 Extra — optional/);

  // Ch. 5 whole + Ch. 5.1 split -> Ch. 5 is main, 5.1 is redundant split-part (skippable)
  assert.equal(cls[items[7].id].role, 'main');
  assert.equal(cls[items[8].id].role, 'split-part');
  assert.equal(cls[items[8].id].skipRecommended, true);

  // Side Story / Author Note -> spinoff, skippable
  assert.equal(cls[items[9].id].role, 'spinoff');
  assert.equal(cls[items[9].id].skipRecommended, true);
  assert.match(cls[items[9].id].label, /Spinoff \/ Author Note — optional/);
});

test('evaluateResolvedSources handles ongoing (RELEASING with null official count) fallback cleanly', () => {
  const ongoingItem = {
    title: 'Ongoing Fantasy',
    kind: 'manga' as const,
    status: 'Releasing',
    totalChapters: undefined,
    officialChapterCount: undefined,
    officialCountVerified: false,
  };

  const cleanOngoing = makeCleanRangeEntry(
    'clean-ongoing',
    'Clean Ongoing',
    Array.from({ length: 60 }, (_, i) => i + 1)
  );

  // Messy ongoing source has 75 raw items, but only 55 unique main chapters + 12 splits + 8 duplicates
  const messyBase = makeEntry('messy-ongoing', 'Messy Ongoing', 75);
  const specs: Array<{ number?: number; title?: string }> = [];
  for (let i = 1; i <= 55; i += 1) specs.push({ number: i, title: `Chapter ${i}` });
  for (let i = 1; i <= 8; i += 1) specs.push({ number: i, title: `Chapter ${i} alt` });
  for (let i = 10; i <= 15; i += 1) {
    specs.push({ number: i + 0.1, title: `Chapter ${i}.1` });
    specs.push({ number: i + 0.2, title: `Chapter ${i}.2` });
  }
  const messyOngoing: ResolvedSourceEntry = {
    ...messyBase,
    itemCount: specs.length,
    items: makeChapterItems('messy-ongoing', specs, messyBase.bestRelease, messyBase.items[0].discoverItem),
  };

  const result = evaluateResolvedSources([messyOngoing, cleanOngoing], {
    rules: DEFAULT_RULES,
    isConnected: false,
    itemKind: 'manga',
    item: ongoingItem,
  });

  assert.equal(result.officialTargetCount, null);
  assert.equal(result.winner?.sourceId, 'clean-ongoing');
});

test('evaluateResolvedSources respects fast-direct connected preference over server-torrents', () => {
  const entries = [
    makeEntry('direct-epub', 'Direct EPUB', 1, { tier: 'direct', format: 'EPUB' }),
    makeEntry('server-epub', 'Server EPUB', 1, { tier: 'server', format: 'EPUB', seeds: 25 }),
  ];

  const fastDirectRules: SmartRoutingRules = {
    ...DEFAULT_RULES,
    connectedPreference: 'fast-direct',
  };

  const pick = pickSmartSource(entries, fastDirectRules, true, 'book');
  assert.equal(pick?.sourceId, 'direct-epub');
});

function makeBookCoverageItem(
  id: string,
  title: string,
  format: 'EPUB' | 'PDF' | 'M4B' | 'MP3',
  sizeMb: number,
  opts: { number?: number; sourceId?: string; seeds?: number } = {}
): SourceCoverageItem {
  const sourceId = opts.sourceId ?? 'shelfmark-server';
  const release: SourceReleaseOption = {
    id: `rel-${id}`,
    sourceId,
    sourceName: sourceId === 'shelfmark-server' ? 'Shelfmark (Home Server)' : sourceId,
    sourceTier: 'server',
    format,
    sizeLabel: `${sizeMb} MB`,
    sizeMb,
    seeds: opts.seeds,
    shelfmarkId: sourceId === 'shelfmark-server' ? id : undefined,
  };
  const discoverItem: DiscoverItem = {
    id,
    title,
    author: 'Frank Herbert',
    kind: format === 'M4B' || format === 'MP3' ? 'audiobook' : 'book',
    format,
    sizeLabel: `${sizeMb} MB`,
    sizeMb,
    sourceId,
    sourceName: release.sourceName,
    sourceTier: 'server',
    sourcesCount: 1,
    seeds: opts.seeds ?? 0,
    coverTheme: 'dune',
    synopsis: 'Test',
    year: 1965,
    releases: [release],
  };
  return {
    id,
    title,
    number: opts.number,
    format,
    sizeLabel: `${sizeMb} MB`,
    sizeMb,
    release,
    discoverItem,
  };
}

test('dedupeSeriesBookItems sorts single-book alternate releases best-first without collapsing alternates', () => {
  const singleBook: DiscoverItem = {
    id: 'dune-1',
    title: 'Dune',
    author: 'Frank Herbert',
    kind: 'book',
    format: 'EPUB',
    sizeLabel: '2 MB',
    sizeMb: 2,
    sourceId: 'shelfmark-server',
    sourceName: 'Shelfmark (Home Server)',
    sourceTier: 'server',
    sourcesCount: 1,
    seeds: 0,
    coverTheme: 'dune',
    synopsis: 'Test',
    year: 1965,
    releases: [],
  };

  const raw = [
    makeBookCoverageItem('sm-summary', 'Summary of Dune', 'EPUB', 0.5),
    makeBookCoverageItem('sm-pdf', 'Dune', 'PDF', 18),
    makeBookCoverageItem('sm-epub', 'Dune', 'EPUB', 2.4),
  ];

  const ranked = dedupeSeriesBookItems(raw, singleBook);
  assert.equal(ranked.length, 3);
  assert.deepEqual(
    ranked.map((r) => r.id),
    ['sm-epub', 'sm-pdf', 'sm-summary']
  );
});

test('dedupeSeriesBookItems collapses multiple versions per book in a book series to the single best version of each book', () => {
  const duneSeries: DiscoverItem = {
    id: 'dune-series',
    title: 'Dune Chronicles',
    author: 'Frank Herbert',
    kind: 'series',
    format: 'EPUB',
    sizeLabel: '6 MB',
    sizeMb: 6,
    sourceId: 'shelfmark-server',
    sourceName: 'Shelfmark (Home Server)',
    sourceTier: 'server',
    sourcesCount: 1,
    seeds: 0,
    coverTheme: 'dune',
    synopsis: 'Test',
    year: 1965,
    releases: [],
    seriesBooks: [
      { id: 'b1', title: 'Dune', author: 'Frank Herbert', seriesPosition: 1 },
      { id: 'b2', title: 'Dune Messiah', author: 'Frank Herbert', seriesPosition: 2 },
      { id: 'b3', title: 'Children of Dune', author: 'Frank Herbert', seriesPosition: 3 },
    ],
  };

  const raw = [
    makeBookCoverageItem('b2-pdf', 'Dune Messiah', 'PDF', 14),
    makeBookCoverageItem('b1-pdf', 'Dune', 'PDF', 22),
    makeBookCoverageItem('b1-summary', 'Study Guide: Dune', 'EPUB', 0.4),
    makeBookCoverageItem('b1-epub', 'Dune (Retail)', 'EPUB', 2.8),
    makeBookCoverageItem('b2-epub', 'Dune Messiah', 'EPUB', 1.9),
    makeBookCoverageItem('b3-epub', 'Children of Dune', 'EPUB', 2.5),
    makeBookCoverageItem('b3-tiny', 'Children of Dune', 'EPUB', 0.05),
  ];

  const deduped = dedupeSeriesBookItems(raw, duneSeries);
  assert.deepEqual(
    deduped.map((r) => r.id),
    ['b1-epub', 'b2-epub', 'b3-epub']
  );
  assert.deepEqual(
    deduped.map((r) => r.number),
    [1, 2, 3]
  );
});

test('attachBookMatches keeps only the single best version per source for each book in a series', () => {
  const duneSeries: DiscoverItem = {
    id: 'dune-series',
    title: 'Dune Chronicles',
    author: 'Frank Herbert',
    kind: 'series',
    format: 'EPUB',
    sizeLabel: '6 MB',
    sizeMb: 6,
    sourceId: 'shelfmark-server',
    sourceName: 'Shelfmark (Home Server)',
    sourceTier: 'server',
    sourcesCount: 1,
    seeds: 0,
    coverTheme: 'dune',
    synopsis: 'Test',
    year: 1965,
    releases: [],
    seriesBooks: [
      { id: 'b1', title: 'Dune', author: 'Frank Herbert', seriesPosition: 1 },
      { id: 'b2', title: 'Dune Messiah', author: 'Frank Herbert', seriesPosition: 2 },
    ],
  };

  const items = [
    makeBookCoverageItem('b1-pdf', 'Dune', 'PDF', 20),
    makeBookCoverageItem('b1-epub', 'Dune', 'EPUB', 2.5),
    makeBookCoverageItem('b2-epub', 'Dune Messiah', 'EPUB', 1.8),
  ];

  const entry: ResolvedSourceEntry = {
    sourceId: 'shelfmark-server',
    sourceName: 'Shelfmark (Home Server)',
    sourceTier: 'server',
    protocolBadge: 'Home Server',
    itemCount: items.length,
    unit: 'books',
    coverageLabel: '3 Releases · Shelfmark',
    bestFormat: 'EPUB',
    items,
    bestRelease: items[1].release,
    chaptersLoaded: true,
    latencyMs: 100,
  };

  const map: Record<string, import('../types/nocturne').BookSourceMatch[]> = {};
  attachBookMatches(map, duneSeries, entry);

  assert.equal(map['dune']?.length, 1);
  assert.equal(map['dune']?.[0].release.id, 'rel-b1-epub');
  assert.equal(map['dune messiah']?.length, 1);
  assert.equal(map['dune messiah']?.[0].release.id, 'rel-b2-epub');
});
