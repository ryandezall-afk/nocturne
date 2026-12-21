import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultServerServicesState,
  DOWNLOADER_SERVICE_IDS,
  getEffectiveServiceStatus,
  getPreferredBookDownloader,
  getPreferredMangaDownloader,
  isSelfHostedServiceConfigured,
  LIBRARY_SERVICE_IDS,
  syncAutoPreferServerDownloaders,
} from './serverServices';
import { evaluateResolvedSources } from './smartPick';
import type { ResolvedSourceEntry, SmartRoutingRules } from '../types/nocturne';

const DEFAULT_RULES: SmartRoutingRules = {
  preferredBookFormat: 'EPUB',
  preferredAudioFormat: 'M4B',
  connectedPreference: 'server-torrents',
  minTorrentSeeds: 3,
};

function makeEntry(overrides: Partial<ResolvedSourceEntry>): ResolvedSourceEntry {
  const sourceId = overrides.sourceId ?? 'gutenberg';
  const sourceName = overrides.sourceName ?? 'Project Gutenberg';
  const sourceTier = overrides.sourceTier ?? 'direct';
  const format = overrides.bestFormat ?? 'EPUB';
  return {
    sourceId,
    sourceName,
    sourceTier,
    protocolBadge: sourceTier === 'server' ? 'Home Server' : 'Direct',
    itemCount: 1,
    unit: 'books',
    coverageLabel: '1 Edition',
    bestFormat: format,
    items: [],
    bestRelease: {
      id: `rel-${sourceId}`,
      sourceId,
      sourceName,
      sourceTier,
      format,
      sizeLabel: '3 MB',
      sizeMb: 3,
      isDirect: sourceTier === 'direct',
    },
    chaptersLoaded: true,
    latencyMs: 50,
    ...overrides,
  };
}

describe('serverServices configuration & prioritization', () => {
  it('splits services cleanly into Library & Reading Servers vs Search & Download Backends', () => {
    assert.deepEqual(LIBRARY_SERVICE_IDS, ['kavita', 'audiobookshelf']);
    assert.deepEqual(DOWNLOADER_SERVICE_IDS, ['shelfmark', 'suwayomi', 'readarr']);
  });

  it('defaults all services to Not Configured so unused services are completely skipped', () => {
    const state = createDefaultServerServicesState();
    assert.equal(state.preferServerDownloaders, false);
    for (const id of [...LIBRARY_SERVICE_IDS, ...DOWNLOADER_SERVICE_IDS]) {
      assert.equal(getEffectiveServiceStatus(state.services[id]).status, 'not_configured');
      assert.equal(isSelfHostedServiceConfigured(id, state), false);
    }
    assert.equal(getPreferredBookDownloader(state), null);
    assert.equal(getPreferredMangaDownloader(state), null);
  });

  it('auto-enables Prefer Server Downloaders when a downloader connects and respects manual toggle-off', () => {
    const state = createDefaultServerServicesState();
    state.services.shelfmark = {
      ...state.services.shelfmark,
      enabled: true,
      url: 'http://192.168.1.50:8084',
      status: 'connected',
    };

    const autoEnabled = syncAutoPreferServerDownloaders(state);
    assert.equal(autoEnabled.preferServerDownloaders, true);

    // User manually turns off Prefer Server Downloaders without deleting server config
    const userDisabled = {
      ...autoEnabled,
      preferServerDownloaders: false,
      preferServerDownloadersUserOverride: true,
    };
    const afterSync = syncAutoPreferServerDownloaders(userDisabled);
    assert.equal(afterSync.preferServerDownloaders, false);
    assert.equal(afterSync.services.shelfmark.url, 'http://192.168.1.50:8084');
  });

  it('prefers Shelfmark over Readarr when both are configured, and uses Readarr when only Readarr is configured', () => {
    const both = createDefaultServerServicesState();
    both.services.shelfmark = {
      ...both.services.shelfmark,
      enabled: true,
      url: 'http://192.168.1.50:8084',
      status: 'connected',
    };
    both.services.readarr = {
      ...both.services.readarr,
      enabled: true,
      url: 'http://192.168.1.50:8787',
      apiKey: 'secret',
      status: 'connected',
    };
    assert.equal(getPreferredBookDownloader(both), 'shelfmark');

    const readarrOnly = createDefaultServerServicesState();
    readarrOnly.services.readarr = {
      ...readarrOnly.services.readarr,
      enabled: true,
      url: 'http://192.168.1.50:8787',
      apiKey: 'secret',
      status: 'connected',
    };
    assert.equal(getPreferredBookDownloader(readarrOnly), 'readarr');
  });

  it('auto-selects Shelfmark > Readarr > Direct for books when Prefer Server Downloaders is ON, and Direct first when OFF', () => {
    const shelfmark = makeEntry({
      sourceId: 'shelfmark-server',
      sourceName: 'Shelfmark (Home Server)',
      sourceTier: 'server',
      protocolBadge: 'Home Server',
      bestFormat: 'EPUB',
    });
    const readarr = makeEntry({
      sourceId: 'readarr-server',
      sourceName: 'Readarr (Home Server)',
      sourceTier: 'server',
      protocolBadge: 'Home Server',
      bestFormat: 'EPUB',
    });
    const direct = makeEntry({
      sourceId: 'standard-ebooks',
      sourceName: 'Standard Ebooks',
      sourceTier: 'direct',
      protocolBadge: 'Direct',
      bestFormat: 'EPUB',
    });

    // Prefer Server Downloaders ON: Shelfmark beats Readarr & Direct (even without Power of Simple isConnected)
    const preferServerRes = evaluateResolvedSources([direct, readarr, shelfmark], {
      rules: DEFAULT_RULES,
      isConnected: false,
      itemKind: 'book',
      preferServerDownloaders: true,
    });
    assert.equal(preferServerRes.winner?.sourceId, 'shelfmark-server');
    assert.deepEqual(
      preferServerRes.rankedSources.map((s) => s.sourceId),
      ['shelfmark-server', 'readarr-server', 'standard-ebooks']
    );

    // Only Readarr + Direct with Prefer Server Downloaders ON: Readarr wins
    const readarrOnlyRes = evaluateResolvedSources([direct, readarr], {
      rules: DEFAULT_RULES,
      isConnected: false,
      itemKind: 'book',
      preferServerDownloaders: true,
    });
    assert.equal(readarrOnlyRes.winner?.sourceId, 'readarr-server');

    // Prefer Server Downloaders OFF: Direct wins while server backends stay listed below
    const preferDirectRes = evaluateResolvedSources([shelfmark, readarr, direct], {
      rules: DEFAULT_RULES,
      isConnected: false,
      itemKind: 'book',
      preferServerDownloaders: false,
    });
    assert.equal(preferDirectRes.winner?.sourceId, 'standard-ebooks');
    assert.equal(preferDirectRes.rankedSources.length, 3);
  });

  it('auto-selects Suwayomi ahead of direct manga sources when Prefer Server Downloaders is ON', () => {
    const suwayomi = makeEntry({
      sourceId: 'suwayomi-server',
      sourceName: 'Suwayomi (Home Server)',
      sourceTier: 'server',
      protocolBadge: 'Home Server',
      bestFormat: 'CBZ',
      unit: 'chapters',
    });
    const mangadex = makeEntry({
      sourceId: 'mangadex',
      sourceName: 'MangaDex',
      sourceTier: 'direct',
      protocolBadge: 'Direct',
      bestFormat: 'CBZ',
      unit: 'chapters',
      itemCount: 120,
    });

    const res = evaluateResolvedSources([mangadex, suwayomi], {
      rules: DEFAULT_RULES,
      isConnected: false,
      itemKind: 'manga',
      preferServerDownloaders: true,
    });
    assert.equal(res.winner?.sourceId, 'suwayomi-server');
    assert.deepEqual(
      res.rankedSources.map((s) => s.sourceId),
      ['suwayomi-server', 'mangadex']
    );
  });

  it('probes Suwayomi via GraphQL when testing connection through Home Server proxy', async () => {
    const { testServerServiceConnection } = await import('./serverServices');
    const state = createDefaultServerServicesState();
    const calls: Array<{ id: string; path: string; method?: string }> = [];

    const result = await testServerServiceConnection(state.services.suwayomi, {
      homeServerProxy: async (id, path, init) => {
        calls.push({ id, path, method: init?.method });
        if (path === '/api/graphql' && init?.method === 'POST') {
          return { ok: true, status_code: 200 };
        }
        return { ok: false, status_code: 404 };
      },
    });

    assert.equal(result.status, 'connected');
    assert.equal(calls[0]?.path, '/api/graphql');
    assert.equal(calls[0]?.method, 'POST');
  });
});
