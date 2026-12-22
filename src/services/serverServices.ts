import { nativeFetchWithTimeout } from '../lib/nativeFetch';
import type {
  SelfHostedServiceId,
  ServerServiceCategory,
  ServerServiceConfig,
  ServerServicesState,
  ServerServiceStatus,
} from '../types/nocturne';

export const SERVER_SERVICES_STORAGE_KEY = 'nocturne_server_services_v1';

export interface ServerServiceDefinition {
  id: SelfHostedServiceId;
  name: string;
  category: ServerServiceCategory;
  mediaLabel: string;
  description: string;
  urlPlaceholder: string;
  authLabel: string;
  authPlaceholder: string;
  authRequired: boolean;
  optional?: boolean;
}

export const LIBRARY_SERVICE_IDS: SelfHostedServiceId[] = ['kavita', 'audiobookshelf'];
export const DOWNLOADER_SERVICE_IDS: SelfHostedServiceId[] = ['shelfmark', 'suwayomi', 'readarr'];
export const ALL_SELF_HOSTED_SERVICE_IDS: SelfHostedServiceId[] = [
  ...LIBRARY_SERVICE_IDS,
  ...DOWNLOADER_SERVICE_IDS,
];

export const SERVER_SERVICE_DEFINITIONS: Record<SelfHostedServiceId, ServerServiceDefinition> = {
  kavita: {
    id: 'kavita',
    name: 'Kavita',
    category: 'library',
    mediaLabel: 'Ebooks & Manga',
    description: 'Syncs your ebooks and manga directly into the Library tab with progress sync.',
    urlPlaceholder: 'http://192.168.1.50:5000',
    authLabel: 'API Key / OPDS Key',
    authPlaceholder: 'Kavita API key',
    authRequired: true,
  },
  audiobookshelf: {
    id: 'audiobookshelf',
    name: 'Audiobookshelf',
    category: 'library',
    mediaLabel: 'Audiobooks',
    description: 'Syncs your audiobooks into the Audio tab for streaming and progress sync.',
    urlPlaceholder: 'http://192.168.1.50:13378',
    authLabel: 'API Token',
    authPlaceholder: 'Audiobookshelf Bearer token',
    authRequired: true,
  },
  shelfmark: {
    id: 'shelfmark',
    name: 'Shelfmark',
    category: 'downloader',
    mediaLabel: 'Ebooks & Audiobooks',
    description: 'Primary server downloader for ebooks and audiobooks in Discover.',
    urlPlaceholder: 'http://192.168.1.50:8084',
    authLabel: 'API Key (optional)',
    authPlaceholder: 'Optional API key',
    authRequired: false,
  },
  suwayomi: {
    id: 'suwayomi',
    name: 'Suwayomi',
    category: 'downloader',
    mediaLabel: 'Manga',
    description: 'Offloads manga chapter downloads to your server from Discover.',
    urlPlaceholder: 'http://192.168.1.50:4567',
    authLabel: 'Auth Token / Basic (optional)',
    authPlaceholder: 'Optional Bearer token or user:pass',
    authRequired: false,
  },
  readarr: {
    id: 'readarr',
    name: 'Readarr',
    category: 'downloader',
    mediaLabel: 'Books & Audiobooks · Optional',
    description: 'Optional fallback downloader used automatically when Shelfmark is not configured.',
    urlPlaceholder: 'http://192.168.1.50:8787',
    authLabel: 'API Key',
    authPlaceholder: 'Readarr API key',
    authRequired: true,
    optional: true,
  },
};

export function createDefaultServiceConfig(id: SelfHostedServiceId): ServerServiceConfig {
  return {
    id,
    enabled: false,
    url: '',
    apiKey: '',
    status: 'not_configured',
  };
}

export function createDefaultServerServicesState(): ServerServicesState {
  return {
    services: {
      kavita: createDefaultServiceConfig('kavita'),
      audiobookshelf: createDefaultServiceConfig('audiobookshelf'),
      shelfmark: createDefaultServiceConfig('shelfmark'),
      suwayomi: createDefaultServiceConfig('suwayomi'),
      readarr: createDefaultServiceConfig('readarr'),
    },
    preferServerDownloaders: false,
    preferServerDownloadersUserOverride: false,
  };
}

export function normalizeServiceBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  return withProto.replace(/\/+$/, '');
}

let inMemoryState: ServerServicesState | null = null;

function canUseStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function';
  } catch {
    return false;
  }
}

export function loadServerServicesState(): ServerServicesState {
  if (inMemoryState) return inMemoryState;
  const fallback = createDefaultServerServicesState();
  if (!canUseStorage()) {
    inMemoryState = fallback;
    return fallback;
  }
  try {
    const raw = localStorage.getItem(SERVER_SERVICES_STORAGE_KEY);
    if (!raw) {
      inMemoryState = fallback;
      return fallback;
    }
    const parsed = JSON.parse(raw) as Partial<ServerServicesState>;
    const mergedServices = { ...fallback.services };
    if (parsed.services && typeof parsed.services === 'object') {
      for (const id of ALL_SELF_HOSTED_SERVICE_IDS) {
        const entry = parsed.services[id];
        if (entry && typeof entry === 'object') {
          const url = typeof entry.url === 'string' ? entry.url : '';
          const enabled = Boolean(entry.enabled);
          const status: ServerServiceStatus =
            !enabled || !url.trim()
              ? 'not_configured'
              : entry.status === 'connected' || entry.status === 'unreachable'
                ? entry.status
                : 'connected';
          mergedServices[id] = {
            id,
            enabled,
            url,
            apiKey: typeof entry.apiKey === 'string' ? entry.apiKey : '',
            status,
            latencyMs: typeof entry.latencyMs === 'number' ? entry.latencyMs : undefined,
            lastError: typeof entry.lastError === 'string' ? entry.lastError : undefined,
            lastTestedAt: typeof entry.lastTestedAt === 'number' ? entry.lastTestedAt : undefined,
          };
        }
      }
    }
    const hydrated: ServerServicesState = {
      services: mergedServices,
      preferServerDownloaders: Boolean(parsed.preferServerDownloaders),
      preferServerDownloadersUserOverride: Boolean(parsed.preferServerDownloadersUserOverride),
    };
    inMemoryState = hydrated;
    return hydrated;
  } catch {
    inMemoryState = fallback;
    return fallback;
  }
}

export function saveServerServicesState(state: ServerServicesState): void {
  inMemoryState = state;
  if (!canUseStorage()) return;
  try {
    localStorage.setItem(SERVER_SERVICES_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Resets the in-memory cache (used in tests).
 */
export function resetServerServicesStateCache(next?: ServerServicesState | null): void {
  inMemoryState = next ?? null;
}

/**
 * Returns the effective connection status for a service, taking into account
 * both direct manual configuration and any Power of Simple Home Server auto-provisioned service.
 */
export function getEffectiveServiceStatus(
  svc: ServerServiceConfig,
  homeServerConfiguredIds?: Set<string> | null
): { status: ServerServiceStatus; viaHomeServer: boolean } {
  const hasDirectUrl = svc.enabled && Boolean(svc.url.trim());
  if (hasDirectUrl) {
    return {
      status: svc.status === 'unreachable' ? 'unreachable' : 'connected',
      viaHomeServer: false,
    };
  }
  if (homeServerConfiguredIds?.has(svc.id)) {
    return {
      status: svc.status === 'unreachable' && svc.viaHomeServer ? 'unreachable' : 'connected',
      viaHomeServer: true,
    };
  }
  return { status: 'not_configured', viaHomeServer: false };
}

/**
 * Returns true if the service is configured and should be queried (either directly
 * or through a connected Power of Simple Home Server). Never returns true for
 * `Not Configured` services so unused services are completely skipped.
 */
export function isSelfHostedServiceConfigured(
  id: SelfHostedServiceId,
  state: ServerServicesState = loadServerServicesState(),
  homeServerConfiguredIds?: Set<string> | null
): boolean {
  const svc = state.services[id];
  if (!svc) return false;
  const eff = getEffectiveServiceStatus(svc, homeServerConfiguredIds);
  // If the Home Server actively reports this service running (without a manual direct URL override),
  // keep it queryable even if an earlier manual test probe failed so Discover can recover automatically.
  if (eff.viaHomeServer && homeServerConfiguredIds?.has(id)) {
    return true;
  }
  return eff.status === 'connected';
}

export function hasDirectServiceConfig(
  id: SelfHostedServiceId,
  state: ServerServicesState = loadServerServicesState()
): boolean {
  const svc = state.services[id];
  return Boolean(svc && svc.enabled && svc.url.trim());
}

export function hasAnyConnectedDownloader(
  state: ServerServicesState = loadServerServicesState(),
  homeServerConfiguredIds?: Set<string> | null
): boolean {
  return DOWNLOADER_SERVICE_IDS.some((id) =>
    isSelfHostedServiceConfigured(id, state, homeServerConfiguredIds)
  );
}

export function hasAnyConnectedLibraryServer(
  state: ServerServicesState = loadServerServicesState(),
  homeServerConfiguredIds?: Set<string> | null
): boolean {
  return LIBRARY_SERVICE_IDS.some((id) =>
    isSelfHostedServiceConfigured(id, state, homeServerConfiguredIds)
  );
}

/**
 * Auto-enables "Prefer Server Downloaders" when at least one download backend
 * (Shelfmark, Suwayomi, or Readarr) is connected, unless the user explicitly toggled it off.
 */
export function syncAutoPreferServerDownloaders(
  state: ServerServicesState,
  homeServerConfiguredIds?: Set<string> | null
): ServerServicesState {
  const hasDownloader = hasAnyConnectedDownloader(state, homeServerConfiguredIds);
  if (hasDownloader && !state.preferServerDownloaders && !state.preferServerDownloadersUserOverride) {
    return {
      ...state,
      preferServerDownloaders: true,
    };
  }
  return state;
}

/**
 * Resolves the preferred book/audiobook download backend:
 * - Prefers Shelfmark when both Shelfmark and Readarr are configured.
 * - Uses Readarr when only Readarr is configured.
 * - Returns null if neither is configured.
 */
export function getPreferredBookDownloader(
  state: ServerServicesState = loadServerServicesState(),
  homeServerConfiguredIds?: Set<string> | null
): 'shelfmark' | 'readarr' | null {
  if (isSelfHostedServiceConfigured('shelfmark', state, homeServerConfiguredIds)) {
    return 'shelfmark';
  }
  if (isSelfHostedServiceConfigured('readarr', state, homeServerConfiguredIds)) {
    return 'readarr';
  }
  return null;
}

/**
 * Resolves the preferred manga download backend (Suwayomi when configured).
 */
export function getPreferredMangaDownloader(
  state: ServerServicesState = loadServerServicesState(),
  homeServerConfiguredIds?: Set<string> | null
): 'suwayomi' | null {
  return isSelfHostedServiceConfigured('suwayomi', state, homeServerConfiguredIds)
    ? 'suwayomi'
    : null;
}

export function buildDirectServiceHeaders(
  id: SelfHostedServiceId,
  apiKey: string
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  const token = apiKey.trim();
  if (!token) return headers;

  switch (id) {
    case 'audiobookshelf':
      headers.Authorization = token.toLowerCase().startsWith('bearer ')
        ? token
        : `Bearer ${token}`;
      break;
    case 'kavita':
      headers['x-api-key'] = token;
      headers.Authorization = token.toLowerCase().startsWith('bearer ')
        ? token
        : `Bearer ${token}`;
      break;
    case 'readarr':
      headers['X-Api-Key'] = token;
      break;
    case 'shelfmark':
      headers['X-API-Key'] = token;
      headers.Authorization = token.toLowerCase().startsWith('bearer ')
        ? token
        : `Bearer ${token}`;
      break;
    case 'suwayomi':
      if (token.includes(':') && !token.toLowerCase().startsWith('bearer ') && !token.toLowerCase().startsWith('basic ')) {
        try {
          headers.Authorization = `Basic ${btoa(token)}`;
        } catch {
          headers.Authorization = `Bearer ${token}`;
        }
      } else if (/^(bearer|basic)\s+/i.test(token)) {
        headers.Authorization = token;
      } else {
        headers.Authorization = `Bearer ${token}`;
      }
      break;
  }
  return headers;
}

export interface DirectServiceFetchOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  params?: Record<string, unknown>;
  body?: unknown;
  contentType?: string;
  timeoutMs?: number;
}

export interface DirectServiceFetchResponse<T = unknown> {
  ok: boolean;
  status_code: number;
  service: SelfHostedServiceId;
  data: T;
  error?: string;
}

export async function directServiceFetch<T = unknown>(
  config: ServerServiceConfig,
  options: DirectServiceFetchOptions
): Promise<DirectServiceFetchResponse<T> | null> {
  const base = normalizeServiceBaseUrl(config.url);
  if (!base) return null;

  const cleanPath = options.path.startsWith('/') ? options.path : `/${options.path}`;
  const url = new URL(`${base}${cleanPath}`);
  if (options.params) {
    for (const [k, v] of Object.entries(options.params)) {
      if (v !== undefined && v !== null) {
        url.searchParams.set(k, String(v));
      }
    }
  }

  const headers = buildDirectServiceHeaders(config.id, config.apiKey);
  let bodyPayload: string | undefined;
  if (options.body !== undefined && options.body !== null) {
    if (options.contentType === 'application/x-www-form-urlencoded' && typeof options.body === 'object') {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      const form = new URLSearchParams();
      for (const [k, v] of Object.entries(options.body as Record<string, unknown>)) {
        if (v !== undefined && v !== null) form.set(k, String(v));
      }
      bodyPayload = form.toString();
    } else {
      headers['Content-Type'] = options.contentType || 'application/json';
      bodyPayload = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    }
  }

  try {
    const res = await nativeFetchWithTimeout(
      url.toString(),
      {
        method: options.method ?? 'GET',
        headers,
        body: bodyPayload,
      },
      options.timeoutMs ?? 25000
    );
    const contentType = res.headers.get('content-type') || '';
    let data: unknown = null;
    if (contentType.includes('application/json')) {
      data = await res.json().catch(() => null);
    } else {
      const text = await res.text().catch(() => '');
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = text;
      }
    }
    return {
      ok: res.ok,
      status_code: res.status,
      service: config.id,
      data: data as T,
      error: res.ok ? undefined : `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status_code: 0,
      service: config.id,
      data: null as T,
      error: err instanceof Error ? err.message : 'Connection failed',
    };
  }
}

export function buildDirectServiceMediaUrl(
  id: 'kavita' | 'audiobookshelf',
  path: string,
  state: ServerServicesState = loadServerServicesState()
): string | null {
  const svc = state.services[id];
  if (!svc || !svc.enabled || !svc.url.trim()) return null;
  const base = normalizeServiceBaseUrl(svc.url);
  if (!base) return null;
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const sep = cleanPath.includes('?') ? '&' : '?';
  const token = svc.apiKey.trim();
  if (!token) return `${base}${cleanPath}`;
  if (id === 'audiobookshelf') {
    return `${base}${cleanPath}${sep}token=${encodeURIComponent(token)}`;
  }
  return `${base}${cleanPath}${sep}apiKey=${encodeURIComponent(token)}`;
}

interface ServiceHealthProbe {
  method?: 'GET' | 'POST';
  path: string;
  body?: unknown;
}

const SERVICE_HEALTH_PROBES: Record<SelfHostedServiceId, ServiceHealthProbe[]> = {
  kavita: [{ path: '/api/Library/libraries' }, { path: '/api/Server/server-info' }],
  audiobookshelf: [{ path: '/api/libraries' }, { path: '/ping' }],
  shelfmark: [
    { path: '/api/health' },
    { path: '/api/stats' },
    { path: '/api/release-sources' },
    { path: '/api/search?query=test' },
  ],
  suwayomi: [
    { method: 'POST', path: '/api/graphql', body: { query: '{ aboutServer { name version } }' } },
    { path: '/api/v1/settings/about' },
    { path: '/api/v1/source/list' },
  ],
  readarr: [{ path: '/api/v1/system/status' }],
};

export async function testServerServiceConnection(
  config: ServerServiceConfig,
  options?: {
    homeServerProxy?: (
      id: SelfHostedServiceId,
      path: string,
      init?: { method?: 'GET' | 'POST'; body?: unknown }
    ) => Promise<{ ok: boolean; status_code?: number } | null>;
  }
): Promise<{ status: ServerServiceStatus; latencyMs: number; error?: string }> {
  const hasDirectUrl = Boolean(config.url.trim());
  const probes = SERVICE_HEALTH_PROBES[config.id];
  const started = performance.now();

  if (hasDirectUrl) {
    let lastError = 'Unreachable';
    for (const probe of probes) {
      const res = await directServiceFetch(config, {
        method: probe.method ?? 'GET',
        path: probe.path,
        body: probe.body,
        timeoutMs: 6000,
      });
      if (res?.ok) {
        return {
          status: 'connected',
          latencyMs: Math.max(1, Math.round(performance.now() - started)),
        };
      }
      if (res?.status_code === 401 || res?.status_code === 403) {
        return {
          status: 'unreachable',
          latencyMs: 0,
          error: `Authentication failed (HTTP ${res.status_code}) — check API key`,
        };
      }
      if (res?.error) {
        lastError = res.error;
      }
    }
    return {
      status: 'unreachable',
      latencyMs: 0,
      error: lastError,
    };
  }

  if (options?.homeServerProxy) {
    for (const probe of probes) {
      const res = await options.homeServerProxy(config.id, probe.path, {
        method: probe.method,
        body: probe.body,
      });
      if (res?.ok) {
        return {
          status: 'connected',
          latencyMs: Math.max(1, Math.round(performance.now() - started)),
        };
      }
    }
    return {
      status: 'unreachable',
      latencyMs: 0,
      error: 'Service unreachable via Home Server',
    };
  }

  return {
    status: 'not_configured',
    latencyMs: 0,
    error: 'Enter a server URL first',
  };
}
