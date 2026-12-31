import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultServerServicesState,
  DOWNLOADER_SERVICE_IDS,
  extractThrownErrorMessage,
  getEffectiveServiceStatus,
  getPreferredBookDownloader,
  getPreferredMangaDownloader,
  isSelfHostedServiceConfigured,
  LIBRARY_SERVICE_IDS,
  normalizeServiceBaseUrl,
  redactSecretsFromText,
  sanitizeDiagnosticUrl,
  syncAutoPreferServerDownloaders,
  testServerServiceConnection,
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
    assert.deepEqual(DOWNLOADER_SERVICE_IDS, [
      'shelfmark',
      'suwayomi',
      'prowlarr',
      'qbittorrent',
      'readarr',
    ]);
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
    const state = createDefaultServerServicesState();
    const calls: Array<{ id: string; path: string; method?: string }> = [];

    const result = await testServerServiceConnection(state.services.suwayomi, {
      homeServerProxy: async (id, path, init) => {
        calls.push({ id, path, method: init?.method });
        if (path === '/api/graphql' && init?.method === 'POST') {
          return { ok: true, status_code: 200, data: { data: { aboutServer: { version: '1.0' } } } };
        }
        return { ok: false, status_code: 404 };
      },
    });

    assert.equal(result.status, 'connected');
    assert.equal(calls[0]?.path, '/api/graphql');
    assert.equal(calls[0]?.method, 'POST');
  });

  it('normalizes Tailscale Serve URLs to https://, strips WebUI hashes/API tails, and preserves subpaths', () => {
    assert.equal(
      normalizeServiceBaseUrl('nighthawk.tail1234.ts.net:8084/'),
      'https://nighthawk.tail1234.ts.net:8084'
    );
    assert.equal(
      normalizeServiceBaseUrl('nighthawk.tail1234.ts.net/shelfmark/#/login?next=/'),
      'https://nighthawk.tail1234.ts.net/shelfmark'
    );
    assert.equal(
      normalizeServiceBaseUrl('https://nighthawk.tail1234.ts.net:9696/api/v1/'),
      'https://nighthawk.tail1234.ts.net:9696'
    );
    assert.equal(
      normalizeServiceBaseUrl('192.168.1.50:8080/webui'),
      'http://192.168.1.50:8080'
    );
    assert.equal(
      normalizeServiceBaseUrl('localhost:4567/api/graphql'),
      'http://localhost:4567'
    );
  });

  it('keeps enabled direct URLs usable even if a previous health probe marked status unreachable', () => {
    const state = createDefaultServerServicesState();
    state.services.shelfmark = {
      ...state.services.shelfmark,
      enabled: true,
      url: 'https://nighthawk.tail1234.ts.net:8084',
      status: 'unreachable',
    };
    assert.equal(isSelfHostedServiceConfigured('shelfmark', state), true);
  });

  it('redacts API keys, passwords, tokens, and SID cookies from diagnostic URLs and error text', () => {
    const cleanUrl = sanitizeDiagnosticUrl(
      'https://admin:supersecret@nighthawk.ts.net:9696/api/v1/search?apikey=my-prowlarr-key&query=dune'
    );
    assert.equal(cleanUrl.includes('supersecret'), false);
    assert.equal(cleanUrl.includes('my-prowlarr-key'), false);
    assert.equal(cleanUrl.includes('nighthawk.ts.net:9696/api/v1/search'), true);
    assert.equal(cleanUrl.includes('query=dune'), true);

    const cleanText = redactSecretsFromText(
      'Failed with Bearer secret-jwt-token, SID=abc123session, key=my-raw-api-key',
      ['my-raw-api-key', 'admin:my-qbit-pass']
    );
    assert.equal(cleanText.includes('secret-jwt-token'), false);
    assert.equal(cleanText.includes('abc123session'), false);
    assert.equal(cleanText.includes('my-raw-api-key'), false);
  });

  it('preserves Tauri Rust plain-string rejections in extractThrownErrorMessage', () => {
    assert.equal(
      extractThrownErrorMessage('error sending request for url (https://nighthawk.ts.net:8084/api/search)'),
      'error sending request for url (https://nighthawk.ts.net:8084/api/search)'
    );
  });

  it('prevents Shelfmark false-green health checks when authenticated endpoints return 401/403 or HTML', async () => {
    const state = createDefaultServerServicesState();
    const probedPaths: string[] = [];

    const authFailResult = await testServerServiceConnection(state.services.shelfmark, {
      homeServerProxy: async (_id, path) => {
        probedPaths.push(path);
        if (path === '/api/release-sources') {
          return {
            ok: false,
            status_code: 401,
            data: { error: 'API key required' },
            target_url: 'https://nighthawk.ts.net:8084/api/release-sources',
          };
        }
        if (path === '/api/health') {
          return { ok: true, status_code: 200, data: { status: 'ok' } };
        }
        return { ok: false, status_code: 404 };
      },
    });

    assert.equal(authFailResult.status, 'unreachable');
    assert.equal(authFailResult.statusCode, 401);
    assert.equal(probedPaths.includes('/api/health'), false);
    assert.match(authFailResult.error || '', /HTTP 401/);
    assert.match(authFailResult.error || '', /API key required/);

    const htmlResult = await testServerServiceConnection(state.services.prowlarr, {
      homeServerProxy: async () => ({
        ok: true,
        status_code: 200,
        data: '<!DOCTYPE html><html><body>Login</body></html>',
        target_url: 'https://nighthawk.ts.net:9696/api/v1/system/status',
      }),
    });

    assert.equal(htmlResult.status, 'unreachable');
    assert.match(htmlResult.error || '', /Received HTML instead of API response/);
  });
});
