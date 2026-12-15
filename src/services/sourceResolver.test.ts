import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  DiscoverItem,
  ResolvedSourceEntry,
  SmartRoutingRules,
  SourceReleaseOption,
} from '../types/nocturne';
import { pickSmartSource, sortResolvedSources } from './sourceResolver';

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

test('pickSmartSource prefers M4B over MP3 for audiobooks', () => {
  const entries = [
    makeEntry('librivox', 'LibriVox', 1, { tier: 'direct', format: 'MP3' }),
    makeEntry('ia-audio', 'Internet Archive Audio', 1, { tier: 'direct', format: 'M4B' }),
  ];

  const pick = pickSmartSource(entries, DEFAULT_RULES, false, 'audiobook');
  assert.equal(pick?.sourceId, 'ia-audio');
});
