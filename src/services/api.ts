import JSZip from 'jszip';
import { isTauriNative, nativeFetch, nativeFetchWithTimeout } from '../lib/nativeFetch';
import {
  ClaimStatusResult,
  ConnectionMode,
  CoverTheme,
  DiscoverFilter,
  DiscoverItem,
  FileFormat,
  LibraryBook,
  MediaKind,
  PowerOfSimpleSession,
  QueueItem,
  QueueOrigin,
  SearchCatalogResult,
  SearchSource,
  SelfHostedServiceId,
  SeriesCollection,
  SourceMediaType,
  SourcePreset,
  SourceReleaseOption,
  SourceSearchStatus,
  SourceTier,
  StorageSnapshot,
  SyncedServiceStatus,
} from '../types/nocturne';
import {
  backfillVaultCovers,
  listVaultBooks,
  saveAudioChapterBlobs,
  saveVaultBook,
  getVaultStorageBreakdown,
} from './localVault';
import { mirrorBlobToDeviceFolder } from './deviceFolder';
import {
  extractAudioCoverDataUrl,
  inspectCbzBlob,
  parseEpubBlob,
  probeAudioDurationSeconds,
} from './archiveParser';
import {
  searchViaAdapter,
  testSourceViaAdapter,
  SEARCH_SOURCE_TIMEOUT_MS,
  type SourceSearchOutcome,
} from './directSearch';
import { getBuiltinAdapter, getImageRefererForUrl } from './sources/registry';
import { IMAGE_ACCEPT_HEADER, sourceFetch, SourceHttpError } from './sources/http';
import { htmlToParagraphs } from './sources/html';
import type { SourceChapter, SourceSearchResult } from './sources/types';
import { groupAndMergeSearchResults } from './searchGrouping';
import {
  clearCatalogSearchCache,
  searchMetadataCatalog,
} from './catalogSearch';
import {
  dedupeLibraryBooks,
  isLibraryBookDeletedTombstone,
} from './librarySync';
import { describeProxyFailure, queryShelfmark, queueShelfmarkDownload } from './shelfmark';
import {
  buildDirectServiceMediaUrl,
  clearServiceDiagnosticError,
  directServiceFetch,
  extractThrownErrorMessage,
  extractUpstreamErrorDetail,
  hasDirectServiceConfig,
  isHtmlResponsePayload,
  isSelfHostedServiceConfigured,
  loadServerServicesState,
  logDownloadServiceFailure,
  sanitizeDiagnosticUrl,
} from './serverServices';
import {
  claimQrSignInSession,
  createQrSignInSession,
  getConnectionDetails,
  getPrimaryServer,
  getSession,
  loadSyncedNocturneSources,
  normalizeServerUrl,
  probeServerHealth,
  saveSyncedNocturneSources,
  serverFetch,
  signIn,
  signOut,
  signUp,
  upsertUserServer,
  type EcosystemConnectionDetails,
  type QrSignInSessionResult,
} from '../lib/ecosystem';

/**
 * Backend Handoff Switch:
 * Wired to live Power of Simple ecosystem + direct on-device sources.
 * All UI screens gracefully handle empty arrays and loading states.
 */
export const USE_MOCK_DATA = false;

const LEGACY_SOURCES_KEY = 'nocturne_sources_v1';
const LEGACY_SOURCES_V2_KEY = 'nocturne_sources_v2';
const LOCAL_SOURCES_KEY = 'nocturne_sources_v3';
const LOCAL_LIBRARY_KEY = 'nocturne_local_library_v1';
const LOCAL_QUEUE_KEY = 'nocturne_local_queue_v1';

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

import {
  BUILTIN_SOURCE_PRESETS,
  DEFAULT_DIRECT_SOURCES,
} from '../data/sourceCatalog';
export { BUILTIN_SOURCE_PRESETS, DEFAULT_DIRECT_SOURCES };

interface CompanionServiceEntry {
  id: string;
  name: string;
  category: string;
  configured: boolean;
}

interface CompanionMediaStorageResponse {
  media_dirs?: string[];
  downloads_dir?: string;
  drives?: Array<{
    device?: string;
    mountpoint?: string;
    total_gb?: number;
    used_gb?: number;
    free_gb?: number;
    total_bytes?: number;
    used_bytes?: number;
    free_bytes?: number;
    percent?: number;
  }>;
}

interface CompanionProxyResponse<T = unknown> {
  ok: boolean;
  status_code: number;
  service: string;
  data: T;
  error?: string;
  target_url?: string;
}

const SELF_HOSTED_SERVICE_SET = new Set<string>([
  'kavita',
  'audiobookshelf',
  'shelfmark',
  'suwayomi',
  'prowlarr',
  'qbittorrent',
  'readarr',
]);

export async function companionProxy<T = unknown>(
  serviceId: string,
  payload: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    path: string;
    params?: Record<string, unknown>;
    body?: unknown;
    contentType?: string;
    timeoutMs?: number;
  },
  serverUrl?: string
): Promise<CompanionProxyResponse<T> | null> {
  const normalizedId = serviceId.toLowerCase();
  const method = (payload.method ?? 'GET').toUpperCase() as NonNullable<typeof payload.method>;
  if (SELF_HOSTED_SERVICE_SET.has(normalizedId)) {
    const id = normalizedId as SelfHostedServiceId;
    const state = loadServerServicesState();
    if (hasDirectServiceConfig(id, state)) {
      const direct = await directServiceFetch<T>(state.services[id], payload);
      if (!direct) return null;
      return {
        ok: direct.ok,
        status_code: direct.status_code,
        service: direct.service,
        data: direct.data,
        error: direct.error,
        target_url: direct.target_url,
      };
    }
  }

  let resolvedServerBase = serverUrl ? normalizeServerUrl(serverUrl) : '';
  if (!resolvedServerBase) {
    try {
      const primary = await getPrimaryServer();
      if (primary?.server_url) {
        resolvedServerBase = normalizeServerUrl(primary.server_url);
      }
    } catch {
      // serverFetch will surface no-server error below
    }
  }
  const cleanUpstreamPath = payload.path.startsWith('/') ? payload.path : `/${payload.path}`;
  const proxyTargetLabel = resolvedServerBase
    ? `${sanitizeDiagnosticUrl(resolvedServerBase)}/api/companion/proxy/${encodeURIComponent(serviceId)} -> ${cleanUpstreamPath}`
    : `/api/companion/proxy/${encodeURIComponent(serviceId)} -> ${cleanUpstreamPath}`;

  try {
    const resp = await serverFetch(`/api/companion/proxy/${encodeURIComponent(serviceId)}`, {
      method: 'POST',
      serverUrl,
      timeoutMs: payload.timeoutMs ?? 25000,
      body: JSON.stringify({
        method,
        path: payload.path,
        params: payload.params ?? null,
        body: payload.body ?? null,
        content_type: payload.contentType ?? null,
      }),
    });
    if (!resp.ok) {
      let detail = `HTTP ${resp.status}`;
      try {
        const errText = await resp.text();
        if (errText) {
          try {
            const errJson = JSON.parse(errText) as unknown;
            detail = extractUpstreamErrorDetail(errJson, detail) ?? detail;
          } catch {
            detail = extractUpstreamErrorDetail(errText, detail) ?? detail;
          }
        }
      } catch {
        // Keep HTTP status fallback
      }
      logDownloadServiceFailure({
        service: normalizedId,
        mode: 'pos-agent',
        method,
        targetUrl: proxyTargetLabel,
        statusCode: resp.status,
        error: detail,
      });
      return {
        ok: false,
        status_code: resp.status,
        service: serviceId,
        data: null as T,
        error: detail,
        target_url: proxyTargetLabel,
      };
    }

    const envelope = (await resp.json()) as CompanionProxyResponse<T>;
    envelope.target_url = proxyTargetLabel;
    if (!envelope.ok) {
      const upstreamErr =
        extractUpstreamErrorDetail(
          envelope.data,
          envelope.error || `HTTP ${envelope.status_code}`
        ) || `HTTP ${envelope.status_code}`;
      envelope.error = upstreamErr;
      logDownloadServiceFailure({
        service: normalizedId,
        mode: 'pos-agent',
        method,
        targetUrl: proxyTargetLabel,
        statusCode: envelope.status_code,
        error: upstreamErr,
      });
    } else if (isHtmlResponsePayload(envelope.data)) {
      const htmlErr =
        'Received HTML page instead of JSON API response (check service auth or URL on Home Server)';
      envelope.ok = false;
      envelope.error = htmlErr;
      logDownloadServiceFailure({
        service: normalizedId,
        mode: 'pos-agent',
        method,
        targetUrl: proxyTargetLabel,
        statusCode: envelope.status_code,
        error: htmlErr,
      });
    } else {
      clearServiceDiagnosticError(normalizedId);
    }
    return envelope;
  } catch (err) {
    const errMsg = extractThrownErrorMessage(err, 'Network error');
    logDownloadServiceFailure({
      service: normalizedId,
      mode: 'pos-agent',
      method,
      targetUrl: proxyTargetLabel,
      statusCode: 0,
      error: errMsg,
    });
    return {
      ok: false,
      status_code: 0,
      service: serviceId,
      data: null as T,
      error: errMsg,
      target_url: proxyTargetLabel,
    };
  }
}

let cachedStreamToken: { token: string; expiresAt: number; serverUrl: string } | null = null;

export async function getCompanionStreamToken(serverUrl?: string): Promise<string | null> {
  const primary = serverUrl ? { server_url: serverUrl } : await getPrimaryServer();
  const base = primary?.server_url;
  if (!base) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    cachedStreamToken &&
    cachedStreamToken.serverUrl === base &&
    cachedStreamToken.expiresAt - 60 > nowSec
  ) {
    return cachedStreamToken.token;
  }
  try {
    const resp = await serverFetch('/api/companion/stream-token', {
      method: 'POST',
      serverUrl: base,
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { stream_token?: string; expires_at?: number };
    if (!data.stream_token) return null;
    cachedStreamToken = {
      token: data.stream_token,
      expiresAt: data.expires_at ?? nowSec + 3600,
      serverUrl: base,
    };
    return data.stream_token;
  } catch {
    return null;
  }
}

export async function buildCompanionMediaUrl(
  serviceId: string,
  path: string,
  serverUrl?: string
): Promise<string | null> {
  const normalizedId = serviceId.toLowerCase();
  if (normalizedId === 'kavita' || normalizedId === 'audiobookshelf') {
    const directUrl = buildDirectServiceMediaUrl(normalizedId, path);
    if (directUrl) return directUrl;
  }
  const primary = serverUrl ? { server_url: serverUrl } : await getPrimaryServer();
  const base = primary?.server_url?.replace(/\/+$/, '');
  if (!base) return null;
  const token = await getCompanionStreamToken(base);
  if (!token) return null;
  const cleanPath = path.replace(/^\/+/, '');
  const sep = cleanPath.includes('?') ? '&' : '?';
  return `${base}/api/companion/proxy/${encodeURIComponent(serviceId)}/${cleanPath}${sep}stream_token=${encodeURIComponent(token)}`;
}

let cachedConfiguredCompanionServices: Set<string> | null = null;

export function getConfiguredHomeServerServiceIds(): Set<string> | null {
  return cachedConfiguredCompanionServices;
}

export function seedConfiguredHomeServerServiceIds(ids: Iterable<string>): void {
  const next = new Set<string>();
  for (const id of ids) {
    if (id && id.trim()) next.add(id.trim().toLowerCase());
  }
  if (next.size > 0 || !cachedConfiguredCompanionServices) {
    cachedConfiguredCompanionServices = next;
  }
}

export function isCompanionServiceConfigured(serviceId: string): boolean | null {
  if (!cachedConfiguredCompanionServices) return null;
  return cachedConfiguredCompanionServices.has(serviceId.toLowerCase());
}

/**
 * Returns true strictly when a server service is configured and ready to be queried
 * (either directly in Server Settings or via a connected Home Server).
 * Returns false for any `Not Configured` service so unused backends are never queried.
 */
export function isServerServiceReady(serviceId: string): boolean {
  const normalizedId = serviceId.toLowerCase();
  if (SELF_HOSTED_SERVICE_SET.has(normalizedId)) {
    return isSelfHostedServiceConfigured(
      normalizedId as SelfHostedServiceId,
      loadServerServicesState(),
      cachedConfiguredCompanionServices
    );
  }
  return cachedConfiguredCompanionServices?.has(normalizedId) === true;
}

async function fetchCompanionServices(serverUrl?: string): Promise<CompanionServiceEntry[]> {
  try {
    const resp = await serverFetch('/api/companion/services', {
      method: 'GET',
      serverUrl,
    });
    if (!resp.ok) return [];
    const json = (await resp.json()) as { services?: CompanionServiceEntry[] };
    const list = Array.isArray(json.services) ? json.services : [];
    if (list.length > 0) {
      cachedConfiguredCompanionServices = new Set(
        list.filter((s) => s.configured).map((s) => s.id.toLowerCase())
      );
    }
    return list;
  } catch {
    return [];
  }
}

async function fetchCompanionMediaStorage(
  serverUrl?: string
): Promise<CompanionMediaStorageResponse | null> {
  try {
    const resp = await serverFetch('/api/companion/storage/media', {
      method: 'GET',
      serverUrl,
    });
    if (!resp.ok) return null;
    return (await resp.json()) as CompanionMediaStorageResponse;
  } catch {
    return null;
  }
}

function summarizeMediaStorage(storage: CompanionMediaStorageResponse | null): {
  mountPath: string;
  usedTb: number;
  totalTb: number;
} {
  const mountPath = storage?.media_dirs?.[0] || storage?.downloads_dir || '/mnt/media';
  const drives = storage?.drives ?? [];
  if (drives.length === 0) {
    return { mountPath, usedTb: 0, totalTb: 0 };
  }

  let totalGb = 0;
  let usedGb = 0;
  for (const d of drives) {
    if (typeof d.total_gb === 'number' && d.total_gb > 0) {
      totalGb += d.total_gb;
      usedGb += typeof d.used_gb === 'number' ? d.used_gb : 0;
    } else if (typeof d.total_bytes === 'number' && d.total_bytes > 0) {
      totalGb += d.total_bytes / (1024 ** 3);
      usedGb += typeof d.used_bytes === 'number' ? d.used_bytes / (1024 ** 3) : 0;
    }
  }

  return {
    mountPath,
    usedTb: +(usedGb / 1024).toFixed(2),
    totalTb: +(totalGb / 1024).toFixed(2),
  };
}

function mapCompanionServicesToStatus(services: CompanionServiceEntry[]): SyncedServiceStatus[] {
  const roleMap: Record<string, { role: string; detail: string }> = {
    readarr: {
      role: 'Books & Indexer Automation',
      detail: 'Proxied via /api/companion/proxy/readarr',
    },
    shelfmark: {
      role: 'Book & Audiobook Downloader',
      detail: 'Proxied via /api/companion/proxy/shelfmark',
    },
    prowlarr: {
      role: 'Indexer Manager (Torznab/Newznab)',
      detail: 'Proxied via /api/companion/proxy/prowlarr',
    },
    audiobookshelf: {
      role: 'Audiobook Streaming & Progress',
      detail: 'Proxied via /api/companion/proxy/audiobookshelf',
    },
    qbittorrent: {
      role: 'VPN Download Queue',
      detail: 'Proxied via /api/companion/proxy/qbittorrent',
    },
    kavita: {
      role: 'Ebook & Manga Server',
      detail: 'Proxied via /api/companion/proxy/kavita',
    },
    komga: {
      role: 'Manga & Comics Server',
      detail: 'Proxied via /api/companion/proxy/komga',
    },
    suwayomi: {
      role: 'Manga Download Automation',
      detail: 'Proxied via /api/companion/proxy/suwayomi',
    },
  };

  const allowedIds = new Set(['readarr', 'shelfmark', 'prowlarr', 'audiobookshelf', 'qbittorrent', 'kavita', 'komga', 'suwayomi']);
  return services
    .filter((s) => allowedIds.has(s.id))
    .map((s) => ({
      id: s.id as SyncedServiceStatus['id'],
      name: s.name,
      role: roleMap[s.id]?.role ?? s.category,
      status: s.configured ? 'online' : 'standby',
      detail: s.configured ? roleMap[s.id]?.detail ?? 'Configured on Home Server' : 'Not configured on server',
    }));
}

async function buildPowerOfSimpleSession(
  serverUrl: string,
  serverName: string,
  username: string
): Promise<PowerOfSimpleSession> {
  const started = performance.now();
  const [servicesList, mediaStorage] = await Promise.all([
    fetchCompanionServices(serverUrl),
    fetchCompanionMediaStorage(serverUrl),
  ]);
  const latencyMs = Math.max(1, Math.round(performance.now() - started));
  const storageSummary = summarizeMediaStorage(mediaStorage);
  const mappedServices = mapCompanionServicesToStatus(servicesList);

  let host = serverUrl;
  try {
    host = new URL(serverUrl).hostname;
  } catch {
    // keep raw
  }

  return {
    serverName: serverName || 'Power of Simple Server',
    serverUrl,
    username,
    latencyMs,
    tailscaleMeshActive: host.endsWith('.ts.net') || host.startsWith('100.'),
    tailscaleIp: host,
    protonVpnKillswitch: mappedServices.some((s) => s.id === 'qbittorrent' && s.status === 'online'),
    vpnExitNode: 'Home Server Gateway',
    storageUsedTb: storageSummary.usedTb,
    storageTotalTb: storageSummary.totalTb,
    mountPath: storageSummary.mountPath,
    services: mappedServices,
  };
}

function loadLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveLocalJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota errors
  }
}

export interface AuthService {
  signInWithCredentials(payload: {
    serverUrl?: string;
    username: string;
    password: string;
  }): Promise<{
    details: EcosystemConnectionDetails;
    session: PowerOfSimpleSession | null;
    claimStatus: ClaimStatusResult | null;
  }>;
  signUpWithCredentials(payload: {
    serverUrl?: string;
    username: string;
    password: string;
  }): Promise<{
    details: EcosystemConnectionDetails;
    session: PowerOfSimpleSession | null;
    needsEmailConfirmation: boolean;
  }>;
  signInWithQr(qrPayloadOrCode: string): Promise<{
    details: EcosystemConnectionDetails;
    session: PowerOfSimpleSession | null;
  }>;
  createQrSignIn(): Promise<QrSignInSessionResult>;
  checkClaimStatus(serverUrl: string): Promise<ClaimStatusResult | null>;
  claimServer(serverUrl: string): Promise<{ ok: boolean; error?: string }>;
  linkServer(serverUrl: string, serverName?: string): Promise<{
    details: EcosystemConnectionDetails;
    session: PowerOfSimpleSession | null;
    claimStatus: ClaimStatusResult | null;
  }>;
  hydrateEcosystemSession(): Promise<{
    details: EcosystemConnectionDetails;
    session: PowerOfSimpleSession | null;
  }>;
  testConnection(session: PowerOfSimpleSession): Promise<{ ok: boolean; latencyMs: number }>;
  disconnect(): Promise<void>;
}

export const authService: AuthService = {
  async checkClaimStatus(serverUrl: string): Promise<ClaimStatusResult | null> {
    const normalized = normalizeServerUrl(serverUrl);
    if (!normalized) return null;
    try {
      const res = await nativeFetchWithTimeout(
        `${normalized}/api/auth/claim-status`,
        { method: 'GET' },
        5000
      );
      if (!res.ok) return null;
      return (await res.json()) as ClaimStatusResult;
    } catch {
      return null;
    }
  },

  async claimServer(serverUrl: string): Promise<{ ok: boolean; error?: string }> {
    const normalized = normalizeServerUrl(serverUrl);
    if (!normalized) return { ok: false, error: 'Invalid server URL.' };
    try {
      const res = await serverFetch('/api/auth/claim', {
        method: 'POST',
        serverUrl: normalized,
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        return { ok: false, error: errBody || `Claim failed (${res.status})` };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to reach Home Server.',
      };
    }
  },

  async hydrateEcosystemSession() {
    const details = await getConnectionDetails({ probeHealth: true, timeoutMs: 5000 });
    if (details.state === 'server_connected' && details.primaryServer && details.session) {
      const email = details.session.user?.email ?? 'Ecosystem Member';
      const posSession = await buildPowerOfSimpleSession(
        details.primaryServer.server_url,
        details.primaryServer.server_name,
        email
      );
      return { details, session: posSession };
    }
    return { details, session: null };
  },

  async signInWithCredentials({ serverUrl, username, password }) {
    const { user } = await signIn(username, password);
    const trimmedUrl = serverUrl?.trim() ? normalizeServerUrl(serverUrl) : '';
    let claimStatus: ClaimStatusResult | null = null;

    if (trimmedUrl) {
      claimStatus = await authService.checkClaimStatus(trimmedUrl);
      if (!claimStatus || claimStatus.claimed) {
        await upsertUserServer({
          server_name: claimStatus?.server_name || 'My Home Server',
          server_url: trimmedUrl,
          is_primary: true,
        });
      }
    }

    const details = await getConnectionDetails({ probeHealth: true, timeoutMs: 5000 });
    let posSession: PowerOfSimpleSession | null = null;
    if (details.state === 'server_connected' && details.primaryServer) {
      posSession = await buildPowerOfSimpleSession(
        details.primaryServer.server_url,
        details.primaryServer.server_name,
        user?.email ?? username
      );
    }

    return { details, session: posSession, claimStatus };
  },

  async signUpWithCredentials({ serverUrl, username, password }) {
    const { session, user } = await signUp(username, password);
    if (!session) {
      return {
        details: {
          state: 'standalone',
          session: null,
          primaryServer: null,
          serverReachable: false,
        },
        session: null,
        needsEmailConfirmation: true,
      };
    }

    const trimmedUrl = serverUrl?.trim() ? normalizeServerUrl(serverUrl) : '';
    if (trimmedUrl) {
      const claimStatus = await authService.checkClaimStatus(trimmedUrl);
      if (!claimStatus || claimStatus.claimed) {
        await upsertUserServer({
          server_name: claimStatus?.server_name || 'My Home Server',
          server_url: trimmedUrl,
          is_primary: true,
        });
      }
    }

    const details = await getConnectionDetails({ probeHealth: true, timeoutMs: 5000 });
    let posSession: PowerOfSimpleSession | null = null;
    if (details.state === 'server_connected' && details.primaryServer) {
      posSession = await buildPowerOfSimpleSession(
        details.primaryServer.server_url,
        details.primaryServer.server_name,
        user?.email ?? username
      );
    }

    return { details, session: posSession, needsEmailConfirmation: false };
  },

  async signInWithQr(qrPayloadOrCode: string) {
    const { user } = await claimQrSignInSession(qrPayloadOrCode);
    const details = await getConnectionDetails({ probeHealth: true, timeoutMs: 5000 });
    let posSession: PowerOfSimpleSession | null = null;
    if (details.state === 'server_connected' && details.primaryServer) {
      posSession = await buildPowerOfSimpleSession(
        details.primaryServer.server_url,
        details.primaryServer.server_name,
        user?.email ?? 'Ecosystem Member'
      );
    }
    return { details, session: posSession };
  },

  async createQrSignIn() {
    return createQrSignInSession({ ttlSeconds: 300 });
  },

  async linkServer(serverUrl: string, serverName?: string) {
    const normalized = normalizeServerUrl(serverUrl);
    if (!normalized) {
      throw new Error('Please enter a valid Home Server URL.');
    }

    const claimStatus = await authService.checkClaimStatus(normalized);
    if (claimStatus && !claimStatus.claimed) {
      const details = await getConnectionDetails({ probeHealth: false });
      return { details, session: null, claimStatus };
    }

    await upsertUserServer({
      server_name: serverName?.trim() || claimStatus?.server_name || 'My Home Server',
      server_url: normalized,
      is_primary: true,
    });

    const details = await getConnectionDetails({ probeHealth: true, timeoutMs: 5000 });
    let posSession: PowerOfSimpleSession | null = null;
    if (details.state === 'server_connected' && details.primaryServer && details.session) {
      posSession = await buildPowerOfSimpleSession(
        details.primaryServer.server_url,
        details.primaryServer.server_name,
        details.session.user?.email ?? 'Ecosystem Member'
      );
    }

    return { details, session: posSession, claimStatus };
  },

  async testConnection(session: PowerOfSimpleSession) {
    const started = performance.now();
    const ok = await probeServerHealth(session.serverUrl, 5000);
    const latencyMs = ok ? Math.max(1, Math.round(performance.now() - started)) : 0;
    return { ok, latencyMs };
  },

  async disconnect() {
    await signOut();
  },
};

export interface CreateSourceInput {
  id?: string;
  name: string;
  url: string;
  searchUrlTemplate?: string;
  tier: SourceTier;
  protocol: SearchSource['protocol'];
  mediaTypes: SourceMediaType[];
  vpnProtected?: boolean;
  apiKey?: string;
  subtitle?: string;
}

export interface SearchCatalogOptions {
  isServerConnected?: boolean;
  enabledSources?: SearchSource[];
  page?: number;
  kindFilter?: DiscoverFilter | MediaKind;
  browseBySourceId?: string;
  signal?: AbortSignal;
  bypassCache?: boolean;
  onProgress?: (partial: SearchCatalogResult) => void;
}

export interface DiscoverService {
  getSources(isServerConnected?: boolean): Promise<SearchSource[]>;
  saveSources(sources: SearchSource[]): void;
  getSourcePresets(): Promise<SourcePreset[]>;
  searchCatalog(
    query?: string,
    options?: SearchCatalogOptions
  ): Promise<SearchCatalogResult>;
  clearSearchCache(): void;
  createSource(input: CreateSourceInput, nextPriority: number): Promise<SearchSource>;
  updateSource(source: SearchSource): Promise<SearchSource>;
  deleteSource(sourceId: string): Promise<void>;
  testSource(source: SearchSource): Promise<{ status: 'online' | 'error'; latencyMs: number; error?: string }>;
}

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const searchQueryCache = new Map<string, { result: SearchCatalogResult; expiresAt: number }>();

export function sourceMatchesKindFilter(
  source: Pick<SearchSource, 'mediaTypes'>,
  kindFilter?: DiscoverFilter | MediaKind
): boolean {
  if (!kindFilter || kindFilter === 'all') return true;
  const types = source.mediaTypes ?? [];
  if (types.length === 0) return true;
  switch (kindFilter) {
    case 'book':
      return types.includes('books') || types.includes('light-novels');
    case 'light-novel':
      return types.includes('light-novels') || types.includes('books');
    case 'audiobook':
      return types.includes('audiobooks');
    case 'manga':
      return types.includes('manga');
    case 'series':
      return (
        types.includes('books') ||
        types.includes('light-novels') ||
        types.includes('manga')
      );
    default:
      return true;
  }
}

function withHardTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout: () => T,
  signal?: AbortSignal
): Promise<T> {
  return new Promise<T>((resolve) => {
    if (signal?.aborted) {
      resolve(onTimeout());
      return;
    }
    let settled = false;
    const finish = (val: T) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(val);
    };
    const onAbort = () => finish(onTimeout());
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = globalThis.setTimeout(() => finish(onTimeout()), timeoutMs);
    promise.then(finish, () => finish(onTimeout()));
  });
}

export function loadPersistedLocalSources(): SearchSource[] {
  const defaultIds = new Set(DEFAULT_DIRECT_SOURCES.map((d) => d.id));
  const v3 = loadLocalJson<SearchSource[] | null>(LOCAL_SOURCES_KEY, null);
  if (Array.isArray(v3) && v3.length > 0) {
    // Ensure all 15 built-in adapters exist in v3 while preserving user toggles & custom sources
    const byId = new Map(v3.map((s) => [s.id, s]));
    const hydratedBuiltins = DEFAULT_DIRECT_SOURCES.map((def) => {
      const existing = byId.get(def.id);
      return existing
        ? { ...def, enabled: existing.enabled, priority: existing.priority, latencyMs: existing.latencyMs ?? 0, status: existing.status ?? 'online' }
        : { ...def };
    });
    const customSources = v3.filter(
      (s) => !defaultIds.has(s.id) && s.isCustom && !s.id.startsWith('readarr-idx-') && !s.id.startsWith('prowlarr-idx-')
    );
    return [...hydratedBuiltins, ...customSources];
  }

  // Migrate legacy nocturne_sources_v2 or v1 -> v3:
  // Hydrate all 15 live-tested built-in adapters immediately enabled on first launch,
  // while preserving any user-added Custom OPDS / Custom Direct Sites.
  const legacy =
    loadLocalJson<SearchSource[] | null>(LEGACY_SOURCES_V2_KEY, null) ??
    loadLocalJson<SearchSource[] | null>(LEGACY_SOURCES_KEY, null);

  if (Array.isArray(legacy) && legacy.length > 0) {
    const legacyById = new Map(legacy.map((s) => [s.id, s]));
    const merged: SearchSource[] = DEFAULT_DIRECT_SOURCES.map((def) => {
      const prev = legacyById.get(def.id);
      if (!prev) return { ...def };
      return {
        ...def,
        enabled: true,
        latencyMs: prev.latencyMs ?? 0,
        status: 'online',
      };
    });
    let nextPrio = merged.length + 1;
    for (const s of legacy) {
      if (
        s.isCustom &&
        !defaultIds.has(s.id) &&
        !s.id.startsWith('readarr-idx-') &&
        !s.id.startsWith('prowlarr-idx-')
      ) {
        merged.push({ ...s, priority: nextPrio++ });
      }
    }
    saveLocalJson(LOCAL_SOURCES_KEY, merged);
    return merged;
  }

  const fresh = DEFAULT_DIRECT_SOURCES.map((d) => ({ ...d }));
  saveLocalJson(LOCAL_SOURCES_KEY, fresh);
  return fresh;
}

function persistLocalAndCloudSources(sources: SearchSource[]): void {
  const persistable = sources.filter(
    (s) => !s.id.startsWith('readarr-idx-') && !s.id.startsWith('prowlarr-idx-')
  );
  saveLocalJson(LOCAL_SOURCES_KEY, persistable);
  void saveSyncedNocturneSources(persistable).catch(() => {
    // Cloud sync is best-effort when signed into Supabase
  });
}

async function searchShelfmarkServer(query: string): Promise<DiscoverItem[]> {
  if (!query.trim()) return [];
  const rawList = await queryShelfmark(query, companionProxy, { resolveReleases: false });
  if (rawList.length === 0) return [];

  return rawList.slice(0, 12).map((r, idx) => {
    const rawId = String(r.id ?? r.md5 ?? r.source_id ?? idx);
    const shelfmarkSource = typeof r.source === 'string' && r.source.trim() ? r.source.trim() : undefined;
    const shelfmarkSourceId =
      typeof r.source_id === 'string' && r.source_id.trim() ? r.source_id.trim() : undefined;
    const shelfmarkProvider =
      typeof r.provider === 'string' && r.provider.trim() ? r.provider.trim() : undefined;
    const title = String(r.title ?? 'Untitled');
    const author = String(r.author ?? (Array.isArray(r.authors) ? r.authors[0] : '') ?? 'Unknown Author');
    const fmtRaw = String(r.format ?? r.extension ?? '').toUpperCase();
    const isAudio =
      fmtRaw === 'M4B' ||
      fmtRaw === 'MP3' ||
      fmtRaw === 'M4A' ||
      String(r.content_type ?? r.media_type ?? '').toLowerCase().includes('audio');
    const format: FileFormat =
      fmtRaw === 'M4B'
        ? 'M4B'
        : fmtRaw === 'MP3' || fmtRaw === 'M4A'
          ? 'MP3'
          : fmtRaw === 'PDF'
            ? 'PDF'
            : fmtRaw === 'CBZ'
              ? 'CBZ'
              : isAudio
                ? 'M4B'
                : 'EPUB';
    const rawSize = r.size;
    let sizeMb = isAudio ? 240 : 3.2;
    let sizeLabel = isAudio ? '240 MB' : '3.2 MB';
    if (typeof rawSize === 'number' && rawSize > 0) {
      sizeMb = +(rawSize / (1024 * 1024)).toFixed(1);
      sizeLabel = `${sizeMb >= 10 ? Math.round(sizeMb) : sizeMb} MB`;
    } else if (typeof rawSize === 'string' && rawSize.trim()) {
      sizeLabel = rawSize.trim();
      const m = rawSize.match(/([\d.]+)\s*(kb|mb|gb)/i);
      if (m) {
        const val = parseFloat(m[1]);
        const unit = m[2].toLowerCase();
        sizeMb = unit === 'gb' ? +(val * 1024).toFixed(1) : unit === 'kb' ? +(val / 1024).toFixed(2) : val;
      }
    }
    const id = `shelfmark-${rawId}`;
    const release: SourceReleaseOption = {
      id: `rel-${id}`,
      sourceId: 'shelfmark-server',
      sourceName: 'Shelfmark (Home Server)',
      sourceTier: 'server',
      format,
      sizeLabel,
      sizeMb,
      vpnProtected: true,
      qualityNote: String(r.source ?? r.publisher ?? 'Shelfmark Direct / Universal'),
      downloadUrl: typeof r.download_url === 'string' ? r.download_url : undefined,
      shelfmarkId: rawId,
      shelfmarkSource,
      shelfmarkSourceId,
      shelfmarkProvider,
      shelfmarkPayload: r,
    };
    return {
      id,
      title,
      author,
      kind: isAudio ? 'audiobook' : 'book',
      format,
      sizeLabel,
      sizeMb,
      sourceId: 'shelfmark-server',
      sourceName: 'Shelfmark (Home Server)',
      sourceTier: 'server',
      sourcesCount: 1,
      seeds: 0,
      coverTheme: pickCoverTheme(title),
      coverImageUrl: typeof r.preview === 'string' ? r.preview : typeof r.cover === 'string' ? r.cover : undefined,
      synopsis: String(r.description ?? r.info ?? 'Downloadable via your Power of Simple Shelfmark server.'),
      year: Number(r.year) || 0,
      releases: [release],
    };
  });
}

async function searchReadarrServer(query: string): Promise<DiscoverItem[]> {
  if (!query.trim()) return [];
  const resp = await companionProxy<
    Array<{
      foreignBookId?: string;
      id?: number;
      title?: string;
      authorTitle?: string;
      author?: { authorName?: string };
      overview?: string;
      releaseDate?: string;
      images?: Array<{ coverType?: string; remoteUrl?: string }>;
    }>
  >('readarr', {
    method: 'GET',
    path: '/api/v1/book/lookup',
    params: { term: query.trim() },
  });

  if (!resp?.ok) {
    throw new Error(describeProxyFailure('Readarr', resp));
  }
  if (!Array.isArray(resp.data)) return [];
  return resp.data.slice(0, 10).map((b, idx) => {
    const title = b.title || 'Untitled Book';
    const author = b.author?.authorName || b.authorTitle || 'Unknown Author';
    const year = b.releaseDate ? new Date(b.releaseDate).getFullYear() || 0 : 0;
    const id = `readarr-${b.foreignBookId ?? b.id ?? idx}`;
    const coverImageUrl = b.images?.find((img) => img.remoteUrl)?.remoteUrl;
    const release: SourceReleaseOption = {
      id: `rel-${id}`,
      sourceId: 'readarr-server',
      sourceName: 'Readarr (Home Server)',
      sourceTier: 'server',
      format: 'EPUB',
      sizeLabel: '3.2 MB',
      sizeMb: 3.2,
      vpnProtected: true,
      qualityNote: 'Home Server Readarr',
      readarrBookId: b.id,
      foreignBookId: b.foreignBookId,
    };
    return {
      id,
      title,
      author,
      kind: 'book',
      format: 'EPUB',
      sizeLabel: '3.2 MB',
      sizeMb: 3.2,
      sourceId: 'readarr-server',
      sourceName: 'Readarr (Home Server)',
      sourceTier: 'server',
      sourcesCount: 1,
      seeds: 0,
      coverTheme: pickCoverTheme(title),
      coverImageUrl,
      foreignBookId: b.foreignBookId,
      synopsis: b.overview || 'Indexed via your Power of Simple Readarr server.',
      year,
      releases: [release],
    };
  });
}

async function searchProwlarrServer(query: string): Promise<DiscoverItem[]> {
  if (!query.trim()) return [];
  const resp = await companionProxy<
    Array<{
      guid?: string;
      indexerId?: number;
      indexer?: string;
      title?: string;
      size?: number;
      seeders?: number;
      leechers?: number;
      downloadUrl?: string;
      magnetUrl?: string;
      categories?: Array<{ id?: number; name?: string }>;
    }>
  >('prowlarr', {
    method: 'GET',
    path: '/api/v1/search',
    params: { query: query.trim(), type: 'search' },
  });

  if (!resp?.ok) {
    throw new Error(describeProxyFailure('Prowlarr', resp));
  }
  if (!Array.isArray(resp.data)) return [];
  return resp.data.slice(0, 10).map((r, idx) => {
    const rawTitle = r.title || 'Untitled Release';
    const lower = rawTitle.toLowerCase();
    const isAudio = lower.includes('m4b') || lower.includes('mp3') || lower.includes('audiobook');
    const isManga = lower.includes('cbz') || lower.includes('cbr') || lower.includes('manga');
    const format: FileFormat = lower.includes('m4b')
      ? 'M4B'
      : lower.includes('mp3')
        ? 'MP3'
        : lower.includes('cbz')
          ? 'CBZ'
          : lower.includes('pdf')
            ? 'PDF'
            : 'EPUB';
    const sizeMb = r.size ? +(r.size / (1024 * 1024)).toFixed(1) : 4.0;
    const id = `prowlarr-${r.indexerId ?? 0}-${idx}`;
    const release: SourceReleaseOption = {
      id: `rel-${id}`,
      sourceId: `prowlarr-idx-${r.indexerId ?? 0}`,
      sourceName: r.indexer || 'Prowlarr Torznab',
      sourceTier: 'server',
      format,
      sizeLabel: `${sizeMb >= 10 ? Math.round(sizeMb) : sizeMb} MB`,
      sizeMb,
      seeds: r.seeders ?? 0,
      peers: r.leechers ?? 0,
      vpnProtected: true,
      qualityNote: 'Prowlarr Torznab',
      downloadUrl: r.downloadUrl,
      magnetUrl: r.magnetUrl,
      guid: r.guid,
      indexerId: r.indexerId,
    };
    return {
      id,
      title: rawTitle,
      author: r.indexer || 'Prowlarr Indexer',
      kind: isAudio ? 'audiobook' : isManga ? 'manga' : 'book',
      format,
      sizeLabel: release.sizeLabel,
      sizeMb,
      sourceId: release.sourceId,
      sourceName: release.sourceName,
      sourceTier: 'server',
      sourcesCount: 1,
      seeds: r.seeders ?? 0,
      coverTheme: pickCoverTheme(rawTitle),
      downloadUrl: r.magnetUrl || r.downloadUrl,
      synopsis: `Torrent/NZB release indexed via Prowlarr (${r.indexer || 'Torznab'}).`,
      year: 0,
      releases: [release],
    };
  });
}

export const discoverService: DiscoverService = {
  async getSources(isServerConnected = false) {
    let localSources = loadPersistedLocalSources();

    // Merge cloud-synced sources from Supabase if the user is signed in
    try {
      const cloudSources = await loadSyncedNocturneSources<SearchSource>();
      if (Array.isArray(cloudSources) && cloudSources.length > 0) {
        const localIds = new Set(localSources.map((s) => s.id));
        const merged = [...localSources];
        for (const cs of cloudSources) {
          if (cs && typeof cs.id === 'string' && typeof cs.name === 'string') {
            if (!localIds.has(cs.id)) {
              merged.push(cs);
              localIds.add(cs.id);
            }
          }
        }
        localSources = merged;
        saveLocalJson(LOCAL_SOURCES_KEY, localSources);
      }
    } catch {
      // Standalone or offline; keep local sources
    }

    const readarrReady = isServerServiceReady('readarr');
    const prowlarrReady = isServerServiceReady('prowlarr');

    if (!isServerConnected && !readarrReady && !prowlarrReady) {
      return localSources;
    }

    const [readarrRes, prowlarrRes] = await Promise.all([
      readarrReady
        ? companionProxy<
            Array<{
              id: number;
              name: string;
              enableRss?: boolean;
              enableInteractiveSearch?: boolean;
              protocol?: string;
              priority?: number;
              fields?: Array<{ name: string; value?: unknown }>;
            }>
          >('readarr', { method: 'GET', path: '/api/v1/indexer' })
        : Promise.resolve(null),
      prowlarrReady
        ? companionProxy<
            Array<{
              id: number;
              name: string;
              enable?: boolean;
              protocol?: string;
              priority?: number;
              fields?: Array<{ name: string; value?: unknown }>;
            }>
          >('prowlarr', { method: 'GET', path: '/api/v1/indexer' })
        : Promise.resolve(null),
    ]);

    const serverSources: SearchSource[] = [];
    if (readarrRes?.ok && Array.isArray(readarrRes.data)) {
      readarrRes.data.forEach((idx, i) => {
        const baseUrlField = idx.fields?.find((f) => f.name === 'baseUrl')?.value;
        const protocolRaw = String(idx.protocol ?? '').toLowerCase();
        const protocol: SearchSource['protocol'] =
          protocolRaw === 'usenet' ? 'Usenet' : protocolRaw === 'torrent' ? 'Torznab' : 'API';
        serverSources.push({
          id: `readarr-idx-${idx.id}`,
          name: idx.name,
          subtitle: `Readarr ${protocol} Indexer · Home Server`,
          url: typeof baseUrlField === 'string' && baseUrlField ? baseUrlField : '/api/companion/proxy/readarr',
          tier: 'server',
          protocol,
          mediaTypes: ['books', 'audiobooks'],
          priority: idx.priority ?? i + 1,
          enabled: idx.enableInteractiveSearch ?? idx.enableRss ?? true,
          latencyMs: 0,
          status: 'online',
          vpnProtected: true,
        });
      });
    }

    if (prowlarrRes?.ok && Array.isArray(prowlarrRes.data)) {
      prowlarrRes.data.forEach((idx, i) => {
        const baseUrlField = idx.fields?.find((f) => f.name === 'baseUrl')?.value;
        const protocolRaw = String(idx.protocol ?? '').toLowerCase();
        const protocol: SearchSource['protocol'] =
          protocolRaw === 'usenet' ? 'Usenet' : 'Torznab';
        serverSources.push({
          id: `prowlarr-idx-${idx.id}`,
          name: idx.name,
          subtitle: `Prowlarr ${protocol} Indexer · Home Server`,
          url: typeof baseUrlField === 'string' && baseUrlField ? baseUrlField : '/api/companion/proxy/prowlarr',
          tier: 'server',
          protocol,
          mediaTypes: ['books', 'audiobooks', 'manga'],
          priority: idx.priority ?? serverSources.length + i + 1,
          enabled: idx.enable ?? true,
          latencyMs: 0,
          status: 'online',
          vpnProtected: true,
        });
      });
    }

    const nonSyncedLocal = localSources.filter(
      (s) => !s.id.startsWith('readarr-idx-') && !s.id.startsWith('prowlarr-idx-')
    );
    return [...nonSyncedLocal, ...serverSources];
  },

  saveSources(sources: SearchSource[]) {
    persistLocalAndCloudSources(sources);
  },

  async getSourcePresets() {
    return BUILTIN_SOURCE_PRESETS;
  },

  clearSearchCache() {
    searchQueryCache.clear();
    clearCatalogSearchCache();
  },

  async searchCatalog(query = '', options) {
    const isServerConnected = options?.isServerConnected ?? false;
    const page = Math.max(1, options?.page ?? 1);
    const rawFilter = options?.kindFilter ?? 'all';
    const browseBySourceId = options?.browseBySourceId;
    const externalSignal = options?.signal;
    const onProgress = options?.onProgress;

    const allSources =
      options?.enabledSources && options.enabledSources.length > 0
        ? options.enabledSources
        : loadPersistedLocalSources();

    // Stage 1: Fast Canonical Metadata Catalog Search (default when not browsing a single source)
    if (!browseBySourceId) {
      const stage1Filter: DiscoverFilter =
        rawFilter === 'series' ? 'all' : (rawFilter as DiscoverFilter);
      const stage1 = await searchMetadataCatalog(query, {
        filter: stage1Filter,
        enabledSources: allSources,
        bypassCache: options?.bypassCache,
        signal: externalSignal,
      });
      const result: SearchCatalogResult = {
        items: stage1.items,
        sourceStatuses: stage1.statuses,
        hasMore: false,
        page: 1,
        pendingSources: 0,
        fromCache: stage1.fromCache,
      };
      onProgress?.(result);
      return result;
    }

    // Optional "Browse by Source" direct single-source mode
    const kindFilter = rawFilter;
    const enabledDirect = allSources
      .filter(
        (s) =>
          s.id === browseBySourceId &&
          s.tier === 'direct'
      )
      .sort((a, b) => a.priority - b.priority);

    const includeReadarr =
      browseBySourceId === 'readarr-server' &&
      Boolean(query.trim()) &&
      (isServerConnected || isServerServiceReady('readarr')) &&
      page === 1;
    const includeShelfmark =
      browseBySourceId === 'shelfmark-server' &&
      Boolean(query.trim()) &&
      (isServerConnected || isServerServiceReady('shelfmark')) &&
      page === 1;
    const includeProwlarr =
      browseBySourceId === 'prowlarr-server' &&
      Boolean(query.trim()) &&
      (isServerConnected || isServerServiceReady('prowlarr')) &&
      page === 1;

    const activeSourceIds = [
      ...enabledDirect.map((s) => s.id),
      ...(includeReadarr ? ['readarr-server'] : []),
      ...(includeShelfmark ? ['shelfmark-server'] : []),
      ...(includeProwlarr ? ['prowlarr-server'] : []),
    ];

    if (activeSourceIds.length === 0) {
      const empty: SearchCatalogResult = {
        items: [],
        sourceStatuses: [],
        hasMore: false,
        page,
        pendingSources: 0,
      };
      onProgress?.(empty);
      return empty;
    }

    // In-memory 5-minute query cache keyed by (query, activeSourceIds, kindFilter, page)
    const cacheKey = `${query.trim().toLowerCase()}::p${page}::${kindFilter}::${[...activeSourceIds]
      .sort()
      .join(',')}`;
    if (!options?.bypassCache) {
      const cached = searchQueryCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        const hit: SearchCatalogResult = { ...cached.result, fromCache: true, pendingSources: 0 };
        onProgress?.(hit);
        return hit;
      }
    }

    interface SourceJob {
      sourceId: string;
      sourceName: string;
      run: () => Promise<SourceSearchOutcome>;
    }

    const jobs: SourceJob[] = [];

    for (const src of enabledDirect) {
      jobs.push({
        sourceId: src.id,
        sourceName: src.name,
        run: () => {
          const perSourceController = new AbortController();
          const onExternalAbort = () => perSourceController.abort();
          if (externalSignal) {
            if (externalSignal.aborted) perSourceController.abort();
            else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
          }

          const started = performance.now();
          const inner = searchViaAdapter(src, query, perSourceController.signal);

          return withHardTimeout(
            inner,
            SEARCH_SOURCE_TIMEOUT_MS,
            () => {
              perSourceController.abort();
              return {
                items: [],
                status: {
                  sourceId: src.id,
                  sourceName: src.name,
                  status: 'error' as const,
                  count: 0,
                  hasMore: false,
                  error: externalSignal?.aborted ? 'Cancelled' : 'Timed out (8s)',
                  latencyMs: Math.max(1, Math.round(performance.now() - started)),
                },
              };
            },
            externalSignal
          ).finally(() => {
            externalSignal?.removeEventListener('abort', onExternalAbort);
          });
        },
      });
    }

    if (includeReadarr) {
      jobs.push({
        sourceId: 'readarr-server',
        sourceName: 'Readarr (Home Server)',
        run: () => {
          const started = performance.now();
          const inner = (async (): Promise<SourceSearchOutcome> => {
            try {
              const items = await searchReadarrServer(query);
              return {
                items,
                status: {
                  sourceId: 'readarr-server',
                  sourceName: 'Readarr (Home Server)',
                  status: items.length > 0 ? 'ok' : 'empty',
                  count: items.length,
                  hasMore: false,
                  latencyMs: Math.max(1, Math.round(performance.now() - started)),
                },
              };
            } catch (err) {
              return {
                items: [],
                status: {
                  sourceId: 'readarr-server',
                  sourceName: 'Readarr (Home Server)',
                  status: 'error',
                  count: 0,
                  hasMore: false,
                  error: err instanceof Error ? err.message : 'Readarr unreachable',
                  latencyMs: Math.max(1, Math.round(performance.now() - started)),
                },
              };
            }
          })();
          return withHardTimeout(
            inner,
            25000,
            () => ({
              items: [],
              status: {
                sourceId: 'readarr-server',
                sourceName: 'Readarr (Home Server)',
                status: 'error' as const,
                count: 0,
                hasMore: false,
                error: externalSignal?.aborted ? 'Cancelled' : 'Timed out (25s)',
                latencyMs: Math.max(1, Math.round(performance.now() - started)),
              },
            }),
            externalSignal
          );
        },
      });
    }

    if (includeShelfmark) {
      jobs.push({
        sourceId: 'shelfmark-server',
        sourceName: 'Shelfmark (Home Server)',
        run: () => {
          const started = performance.now();
          const inner = (async (): Promise<SourceSearchOutcome> => {
            try {
              const items = await searchShelfmarkServer(query);
              return {
                items,
                status: {
                  sourceId: 'shelfmark-server',
                  sourceName: 'Shelfmark (Home Server)',
                  status: items.length > 0 ? 'ok' : 'empty',
                  count: items.length,
                  hasMore: false,
                  latencyMs: Math.max(1, Math.round(performance.now() - started)),
                },
              };
            } catch (err) {
              return {
                items: [],
                status: {
                  sourceId: 'shelfmark-server',
                  sourceName: 'Shelfmark (Home Server)',
                  status: 'error',
                  count: 0,
                  hasMore: false,
                  error: err instanceof Error ? err.message : 'Shelfmark unreachable',
                  latencyMs: Math.max(1, Math.round(performance.now() - started)),
                },
              };
            }
          })();
          return withHardTimeout(
            inner,
            25000,
            () => ({
              items: [],
              status: {
                sourceId: 'shelfmark-server',
                sourceName: 'Shelfmark (Home Server)',
                status: 'error' as const,
                count: 0,
                hasMore: false,
                error: externalSignal?.aborted ? 'Cancelled' : 'Timed out (25s)',
                latencyMs: Math.max(1, Math.round(performance.now() - started)),
              },
            }),
            externalSignal
          );
        },
      });
    }

    if (includeProwlarr) {
      jobs.push({
        sourceId: 'prowlarr-server',
        sourceName: 'Prowlarr (Home Server)',
        run: () => {
          const started = performance.now();
          const inner = (async (): Promise<SourceSearchOutcome> => {
            try {
              const items = await searchProwlarrServer(query);
              return {
                items,
                status: {
                  sourceId: 'prowlarr-server',
                  sourceName: 'Prowlarr (Home Server)',
                  status: items.length > 0 ? 'ok' : 'empty',
                  count: items.length,
                  hasMore: false,
                  latencyMs: Math.max(1, Math.round(performance.now() - started)),
                },
              };
            } catch (err) {
              return {
                items: [],
                status: {
                  sourceId: 'prowlarr-server',
                  sourceName: 'Prowlarr (Home Server)',
                  status: 'error',
                  count: 0,
                  hasMore: false,
                  error: err instanceof Error ? err.message : 'Prowlarr unreachable',
                  latencyMs: Math.max(1, Math.round(performance.now() - started)),
                },
              };
            }
          })();
          return withHardTimeout(
            inner,
            25000,
            () => ({
              items: [],
              status: {
                sourceId: 'prowlarr-server',
                sourceName: 'Prowlarr (Home Server)',
                status: 'error' as const,
                count: 0,
                hasMore: false,
                error: externalSignal?.aborted ? 'Cancelled' : 'Timed out (25s)',
                latencyMs: Math.max(1, Math.round(performance.now() - started)),
              },
            }),
            externalSignal
          );
        },
      });
    }

    // Progressive Streaming Merge: emit immediately as each source resolves
    const resolvedBuckets: DiscoverItem[][] = jobs.map(() => []);
    const statuses: SourceSearchStatus[] = jobs.map((j) => ({
      sourceId: j.sourceId,
      sourceName: j.sourceName,
      status: 'searching',
      count: 0,
      hasMore: false,
      latencyMs: 0,
    }));
    let pendingSources = jobs.length;

    const buildSnapshot = (): SearchCatalogResult => {
      const mergedItems = groupAndMergeSearchResults(
        resolvedBuckets.filter((b) => b.length > 0),
        query
      );
      const completedStatuses = statuses.filter((s) => s.status !== 'searching');
      return {
        items: mergedItems,
        sourceStatuses: [...statuses],
        hasMore: completedStatuses.some((s) => s.hasMore),
        page,
        pendingSources,
      };
    };

    // Emit initial searching state immediately so UI shows compact streaming pill
    if (!externalSignal?.aborted && onProgress) {
      onProgress(buildSnapshot());
    }

    const wrappedPromises = jobs.map((job, idx) =>
      job.run().then((outcome) => {
        if (externalSignal?.aborted) return outcome;
        resolvedBuckets[idx] = outcome.items;
        statuses[idx] = outcome.status;
        pendingSources = Math.max(0, pendingSources - 1);
        if (onProgress) {
          onProgress(buildSnapshot());
        }
        return outcome;
      })
    );

    await Promise.all(wrappedPromises);

    const finalResult = buildSnapshot();
    finalResult.pendingSources = 0;

    if (!externalSignal?.aborted) {
      const anyNonError = finalResult.sourceStatuses.some((s) => s.status !== 'error');
      if (anyNonError) {
        searchQueryCache.set(cacheKey, {
          result: finalResult,
          expiresAt: Date.now() + SEARCH_CACHE_TTL_MS,
        });
      }
    }

    return finalResult;
  },

  async createSource(input, nextPriority) {
    const cleanUrl = input.url.trim();
    if (input.tier === 'server') {
      if (isServerServiceReady('prowlarr')) {
        const prowlarrPayload = {
          enable: true,
          redirect: false,
          supportsRss: true,
          supportsSearch: true,
          protocol: input.protocol === 'Usenet' ? 'usenet' : 'torrent',
          priority: nextPriority,
          name: input.name.trim(),
          appProfileId: 1,
          implementation: input.protocol === 'Usenet' ? 'Newznab' : 'Torznab',
          configContract: input.protocol === 'Usenet' ? 'NewznabSettings' : 'TorznabSettings',
          fields: [
            { name: 'baseUrl', value: cleanUrl },
            { name: 'apiKey', value: input.apiKey?.trim() || '' },
          ],
        };
        const prowlarrCreate = await companionProxy<{ id?: number }>('prowlarr', {
          method: 'POST',
          path: '/api/v1/indexer',
          body: prowlarrPayload,
        });
        if (prowlarrCreate?.ok && prowlarrCreate.data?.id) {
          return {
            id: `prowlarr-idx-${prowlarrCreate.data.id}`,
            name: input.name.trim(),
            subtitle: `Prowlarr ${input.protocol} Indexer · Home Server`,
            url: cleanUrl,
            tier: 'server',
            protocol: input.protocol,
            mediaTypes:
              input.mediaTypes.length > 0 ? input.mediaTypes : ['books', 'audiobooks', 'manga'],
            priority: nextPriority,
            enabled: true,
            latencyMs: 0,
            status: 'online',
            vpnProtected: true,
          };
        }
      }

      if (isServerServiceReady('readarr')) {
        const payload = {
          enableRss: true,
          enableAutomaticSearch: true,
          enableInteractiveSearch: true,
          supportsRss: true,
          supportsSearch: true,
          protocol: input.protocol === 'Usenet' ? 'usenet' : 'torrent',
          priority: nextPriority,
          name: input.name.trim(),
          implementation: input.protocol === 'Usenet' ? 'Newznab' : 'Torznab',
          configContract: input.protocol === 'Usenet' ? 'NewznabSettings' : 'TorznabSettings',
          fields: [
            { name: 'baseUrl', value: cleanUrl },
            { name: 'apiKey', value: input.apiKey?.trim() || '' },
          ],
        };
        const readarrCreate = await companionProxy<{ id?: number }>('readarr', {
          method: 'POST',
          path: '/api/v1/indexer',
          body: payload,
        });
        if (readarrCreate?.ok && readarrCreate.data?.id) {
          return {
            id: `readarr-idx-${readarrCreate.data.id}`,
            name: input.name.trim(),
            subtitle: `Readarr ${input.protocol} Indexer · Home Server`,
            url: cleanUrl,
            tier: 'server',
            protocol: input.protocol,
            mediaTypes: input.mediaTypes.length > 0 ? input.mediaTypes : ['books', 'audiobooks'],
            priority: nextPriority,
            enabled: true,
            latencyMs: 0,
            status: 'online',
            vpnProtected: true,
          };
        }
      }
    }

    const isBuiltinPreset = Boolean(input.id);
    const created: SearchSource = {
      id: input.id || `src-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: input.name.trim(),
      subtitle:
        input.subtitle?.trim() ||
        (input.tier === 'server'
          ? `${input.protocol} Indexer${input.vpnProtected ? ' · Home Server VPN' : ''}`
          : input.protocol === 'OPDS'
            ? 'Custom OPDS Feed'
            : 'Custom Direct Source'),
      url: cleanUrl,
      searchUrlTemplate: input.searchUrlTemplate?.trim() || undefined,
      tier: input.tier,
      protocol: input.protocol,
      mediaTypes: input.mediaTypes.length > 0 ? input.mediaTypes : ['books'],
      priority: nextPriority,
      enabled: true,
      latencyMs: 0,
      status: 'online',
      vpnProtected: input.tier === 'server' ? input.vpnProtected ?? true : false,
      apiKey: input.apiKey?.trim() || undefined,
      isCustom: !isBuiltinPreset,
    };

    const existing = loadPersistedLocalSources();
    const deduped = existing.filter((s) => s.id !== created.id);
    persistLocalAndCloudSources([...deduped, created]);
    return created;
  },

  async updateSource(source) {
    if (source.id.startsWith('readarr-idx-') || source.id.startsWith('prowlarr-idx-')) {
      const svc = source.id.startsWith('prowlarr-idx-') ? 'prowlarr' : 'readarr';
      const numericId = Number(source.id.replace(/^(readarr|prowlarr)-idx-/, ''));
      const current = await companionProxy<Record<string, unknown>>(svc, {
        method: 'GET',
        path: `/api/v1/indexer/${numericId}`,
      });
      if (current?.ok && current.data) {
        const updatedBody = {
          ...current.data,
          name: source.name,
          priority: source.priority,
          enable: source.enabled,
          enableRss: source.enabled,
          enableInteractiveSearch: source.enabled,
        };
        await companionProxy(svc, {
          method: 'PUT',
          path: `/api/v1/indexer/${numericId}`,
          body: updatedBody,
        });
      }
      return source;
    }

    const existing = loadPersistedLocalSources();
    const updated = existing.map((s) => (s.id === source.id ? source : s));
    persistLocalAndCloudSources(updated);
    return source;
  },

  async deleteSource(sourceId) {
    if (sourceId.startsWith('readarr-idx-') || sourceId.startsWith('prowlarr-idx-')) {
      const svc = sourceId.startsWith('prowlarr-idx-') ? 'prowlarr' : 'readarr';
      const numericId = Number(sourceId.replace(/^(readarr|prowlarr)-idx-/, ''));
      await companionProxy(svc, {
        method: 'DELETE',
        path: `/api/v1/indexer/${numericId}`,
      });
      return;
    }
    const existing = loadPersistedLocalSources();
    persistLocalAndCloudSources(existing.filter((s) => s.id !== sourceId));
  },

  async testSource(source) {
    const started = performance.now();
    if (source.tier === 'server') {
      const svc =
        source.id.startsWith('prowlarr-idx-') || isServerServiceReady('prowlarr')
          ? 'prowlarr'
          : 'readarr';
      const res = await companionProxy(svc, {
        method: 'GET',
        path: '/api/v1/system/status',
      });
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      return {
        status: res?.ok ? 'online' : 'error',
        latencyMs: res?.ok ? latencyMs : 0,
        error: res?.ok
          ? undefined
          : describeProxyFailure(svc === 'prowlarr' ? 'Prowlarr' : 'Readarr', res),
      };
    }

    return testSourceViaAdapter(source);
  },
};

export interface LibraryService {
  getLibrary(isServerConnected?: boolean): Promise<LibraryBook[]>;
  saveLocalLibrary(books: LibraryBook[]): void;
  getSeries(books?: LibraryBook[]): Promise<SeriesCollection[]>;
  createImportedBook(input: {
    title: string;
    author: string;
    format: FileFormat;
    sizeMb?: number;
    coverTheme?: CoverTheme;
    durationHours?: number;
    file?: File;
  }): Promise<LibraryBook>;
  syncLibrary(mode: ConnectionMode): Promise<{ syncedAt: number; books?: LibraryBook[] }>;
}

export async function fetchAudiobookshelfPlayback(itemId: string): Promise<{
  streamUrl: string | null;
  chapters: { id: string; title: string; start: number; end: number }[];
  durationSeconds?: number;
}> {
  const resp = await companionProxy<{
    duration?: number;
    chapters?: Array<{ id?: number | string; title?: string; start?: number; end?: number }>;
    audioTracks?: Array<{ contentUrl?: string }>;
  }>('audiobookshelf', {
    method: 'POST',
    path: `/api/items/${encodeURIComponent(itemId)}/play`,
    body: {
      deviceInfo: { clientName: 'Nocturne' },
      supportedMimeTypes: ['audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/flac', 'application/x-mpegURL'],
    },
  });

  if (resp?.ok && resp.data) {
    const firstTrack = resp.data.audioTracks?.[0]?.contentUrl;
    const rawPath = firstTrack || `/api/items/${encodeURIComponent(itemId)}/file/0`;
    const streamUrl = await buildCompanionMediaUrl('audiobookshelf', rawPath);
    const chapters = (resp.data.chapters ?? []).map((ch, idx) => ({
      id: String(ch.id ?? idx),
      title: ch.title || `Chapter ${idx + 1}`,
      start: Number(ch.start ?? 0),
      end: Number(ch.end ?? 0),
    }));
    return {
      streamUrl,
      chapters,
      durationSeconds: resp.data.duration ? Math.round(resp.data.duration) : undefined,
    };
  }

  const fallbackUrl = await buildCompanionMediaUrl(
    'audiobookshelf',
    `/api/items/${encodeURIComponent(itemId)}/file/0`
  );
  return { streamUrl: fallbackUrl, chapters: [] };
}

const mangaDexChapterListCache = new Map<
  string,
  {
    total: number;
    chapters: Array<{ id: string; chapter: string; title: string; volume?: string; pages?: number }>;
    externalOnly?: boolean;
    expiresAt: number;
  }
>();

export async function fetchMangaDexChapterList(
  mangaId: string,
  limit = 100
): Promise<{
  total: number;
  chapters: Array<{ id: string; chapter: string; title: string; volume?: string; pages?: number }>;
  externalOnly?: boolean;
  error?: string;
}> {
  const cached = mangaDexChapterListCache.get(mangaId);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      total: cached.total,
      chapters: cached.chapters,
      externalOnly: cached.externalOnly,
    };
  }
  const ratings =
    'contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&contentRating[]=pornographic';
  const feedBase =
    `https://api.mangadex.org/manga/${encodeURIComponent(mangaId)}/feed` +
    `?translatedLanguage[]=en&order[chapter]=asc&limit=${limit}&includeEmptyPages=0&includeFuturePublishAt=0&includeExternalUrl=0&${ratings}`;

  try {
    const res = await nativeFetchWithTimeout(feedBase, { method: 'GET' }, 12000);
    if (!res.ok) {
      return {
        total: 0,
        chapters: [],
        error: res.status === 429 ? 'MangaDex rate limited — tap to retry' : `MangaDex HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as {
      total?: number;
      data?: Array<{
        id: string;
        attributes?: {
          chapter?: string | null;
          title?: string | null;
          volume?: string | null;
          pages?: number;
          externalUrl?: string | null;
        };
      }>;
    };
    const seenChapterNums = new Set<string>();
    const chapters: Array<{
      id: string;
      chapter: string;
      title: string;
      volume?: string;
      pages?: number;
    }> = [];
    for (const ch of data.data ?? []) {
      if (ch.attributes?.externalUrl && (!ch.attributes?.pages || ch.attributes.pages <= 0)) {
        continue;
      }
      const chNum = ch.attributes?.chapter?.trim() || (ch.attributes?.title ? `OS-${chapters.length + 1}` : String(chapters.length + 1));
      // Deduplicate alternate scanlation uploads for the same chapter number
      if (seenChapterNums.has(chNum)) continue;
      seenChapterNums.add(chNum);
      const isOneShot = chNum.startsWith('OS-');
      chapters.push({
        id: ch.id,
        chapter: isOneShot ? '1' : chNum,
        title: ch.attributes?.title?.trim()
          ? isOneShot
            ? ch.attributes.title.trim()
            : `Ch. ${chNum} — ${ch.attributes.title.trim()}`
          : isOneShot
          ? 'Oneshot'
          : `Chapter ${chNum}`,
        volume: ch.attributes?.volume || undefined,
        pages: ch.attributes?.pages,
      });
    }

    // If MangaDex returned 0 self-hosted English chapters, check whether it only has external official links (e.g. MangaPlus)
    let externalOnly = false;
    if (chapters.length === 0) {
      const extUrl =
        `https://api.mangadex.org/manga/${encodeURIComponent(mangaId)}/feed` +
        `?translatedLanguage[]=en&limit=1&includeExternalUrl=1&${ratings}`;
      const extRes = await nativeFetchWithTimeout(extUrl, { method: 'GET' }, 8000).catch(() => null);
      if (extRes?.ok) {
        const extData = (await extRes.json()) as { total?: number; data?: unknown[] };
        if ((extData.total ?? extData.data?.length ?? 0) > 0) {
          externalOnly = true;
        }
      }
    }

    const result = {
      total: Math.max(chapters.length, data.total ?? chapters.length),
      chapters,
      externalOnly,
    };
    mangaDexChapterListCache.set(mangaId, {
      ...result,
      expiresAt: Date.now() + SEARCH_CACHE_TTL_MS,
    });
    return result;
  } catch (err) {
    return {
      total: 0,
      chapters: [],
      error: err instanceof Error ? err.message : 'Network timeout — tap to retry',
    };
  }
}

export async function fetchMangaDexChapters(
  mangaId: string
): Promise<Array<{ id: string; chapter: string; title: string }>> {
  const list = await fetchMangaDexChapterList(mangaId, 50);
  return list.chapters.map(({ id, chapter, title }) => ({ id, chapter, title }));
}

export async function fetchMangaDexChapterPages(chapterId: string): Promise<string[]> {
  try {
    const res = await sourceFetch(
      `https://api.mangadex.org/at-home/server/${encodeURIComponent(chapterId)}`,
      {
        method: 'GET',
        headers: { 'User-Agent': 'Nocturne/1.0' },
        accept: 'application/json',
        timeoutMs: 12000,
      }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      baseUrl?: string;
      chapter?: { hash?: string; data?: string[]; dataSaver?: string[] };
    };
    const base = data.baseUrl;
    const hash = data.chapter?.hash;
    const files = data.chapter?.data?.length ? data.chapter.data : data.chapter?.dataSaver;
    const mode = data.chapter?.data?.length ? 'data' : 'data-saver';
    if (!base || !hash || !files) return [];
    return files.map((file) => `${base}/${mode}/${hash}/${file}`);
  } catch {
    return [];
  }
}

export async function fetchKomgaSeriesPages(seriesId: string): Promise<string[]> {
  const booksResp = await companionProxy<{
    content?: Array<{ id: string; media?: { pagesCount?: number } }>;
  }>('komga', {
    method: 'GET',
    path: `/api/v1/series/${encodeURIComponent(seriesId)}/books`,
    params: { size: 5 },
  });
  const firstBook = booksResp?.data?.content?.[0];
  if (!firstBook) return [];
  const pagesCount = Math.min(firstBook.media?.pagesCount ?? 20, 120);
  const urls: string[] = [];
  for (let p = 1; p <= pagesCount; p += 1) {
    const u = await buildCompanionMediaUrl(
      'komga',
      `/api/v1/books/${encodeURIComponent(firstBook.id)}/pages/${p}`
    );
    if (u) urls.push(u);
  }
  return urls;
}

export async function fetchKomgaSeriesChapters(
  seriesId: string
): Promise<Array<{ id: string; title: string; pagesCount: number }>> {
  const booksResp = await companionProxy<{
    content?: Array<{ id: string; name?: string; metadata?: { title?: string; number?: string }; media?: { pagesCount?: number } }>;
  }>('komga', {
    method: 'GET',
    path: `/api/v1/series/${encodeURIComponent(seriesId)}/books`,
    params: { size: 100 },
  });
  const list = booksResp?.data?.content ?? [];
  return list.map((b, idx) => ({
    id: b.id,
    title: b.metadata?.title || b.name || `Chapter ${b.metadata?.number ?? idx + 1}`,
    pagesCount: Math.min(b.media?.pagesCount ?? 20, 200),
  }));
}

export async function fetchKomgaBookPages(bookId: string, pagesCount: number): Promise<string[]> {
  const safeCount = Math.max(1, Math.min(pagesCount || 20, 200));
  const urls: string[] = [];
  for (let p = 1; p <= safeCount; p += 1) {
    const u = await buildCompanionMediaUrl(
      'komga',
      `/api/v1/books/${encodeURIComponent(bookId)}/pages/${p}`
    );
    if (u) urls.push(u);
  }
  return urls;
}

export async function fetchKavitaSeriesChapters(
  seriesId: string
): Promise<Array<{ id: string; title: string; pagesCount: number }>> {
  const volResp = await companionProxy<
    Array<{
      id: number;
      name?: string;
      chapters?: Array<{ id: number; title?: string; range?: string; pages?: number }>;
    }>
  >('kavita', {
    method: 'GET',
    path: '/api/Series/volumes',
    params: { seriesId },
  });
  const volumes = Array.isArray(volResp?.data) ? volResp.data : [];
  const chapters: Array<{ id: string; title: string; pagesCount: number }> = [];
  for (const vol of volumes) {
    for (const ch of vol.chapters ?? []) {
      chapters.push({
        id: String(ch.id),
        title: ch.title || (ch.range ? `Ch. ${ch.range}` : `Chapter ${chapters.length + 1}`),
        pagesCount: Math.max(1, Math.min(ch.pages ?? 20, 200)),
      });
    }
  }
  return chapters;
}

export async function fetchKavitaChapterPages(
  chapterId: string,
  pagesCount: number
): Promise<string[]> {
  const safeCount = Math.max(1, Math.min(pagesCount || 20, 200));
  const urls: string[] = [];
  for (let p = 0; p < safeCount; p += 1) {
    const u = await buildCompanionMediaUrl(
      'kavita',
      `/api/Reader/image?chapterId=${encodeURIComponent(chapterId)}&page=${p}`
    );
    if (u) urls.push(u);
  }
  return urls;
}

export async function fetchKavitaBookStreamUrl(seriesId: string): Promise<string | undefined> {
  const chapters = await fetchKavitaSeriesChapters(seriesId);
  if (chapters.length > 0) {
    return (
      (await buildCompanionMediaUrl(
        'kavita',
        `/api/Download/chapter?chapterId=${encodeURIComponent(chapters[0].id)}`
      )) ?? undefined
    );
  }
  return (
    (await buildCompanionMediaUrl(
      'kavita',
      `/api/Download/series?seriesId=${encodeURIComponent(seriesId)}`
    )) ?? undefined
  );
}

export async function streamHtmlMangaPages(pageUrl: string): Promise<string[]> {
  let referer: string | undefined;
  try {
    referer = getImageRefererForUrl(pageUrl) ?? `${new URL(pageUrl).origin}/`;
  } catch {
    referer = undefined;
  }
  const res = await sourceFetch(pageUrl, {
    method: 'GET',
    referer,
    timeoutMs: 12000,
  });
  if (!res.ok) throw new SourceHttpError(pageUrl, res.status, res.statusText);
  const html = await res.text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const imgs = Array.from(doc.querySelectorAll('img'));
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const img of imgs) {
    const raw =
      img.getAttribute('data-src') ||
      img.getAttribute('data-original') ||
      img.getAttribute('data-lazy-src') ||
      img.getAttribute('src') ||
      '';
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('data:')) continue;
    try {
      const abs = new URL(trimmed, pageUrl).toString();
      if (!/^https?:\/\//i.test(abs)) continue;
      if (/logo|avatar|icon|banner|ads|spinner|loading/i.test(abs)) continue;
      if (!seen.has(abs)) {
        seen.add(abs);
        urls.push(abs);
      }
    } catch {
      // ignore invalid URLs
    }
  }
  return urls;
}

export interface StreamedHtmlChapter {
  title: string;
  paragraphs: string[];
  nextUrl?: string;
  prevUrl?: string;
}

export async function streamHtmlChapter(chapterUrl: string): Promise<StreamedHtmlChapter> {
  let referer: string | undefined;
  try {
    referer = `${new URL(chapterUrl).origin}/`;
  } catch {
    referer = undefined;
  }
  const res = await sourceFetch(chapterUrl, {
    method: 'GET',
    referer,
    timeoutMs: 12000,
  });
  if (!res.ok) throw new SourceHttpError(chapterUrl, res.status, res.statusText);
  const html = await res.text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, nav, header, footer, aside, noscript, iframe, form').forEach((n) => n.remove());

  const title =
    doc.querySelector('h1')?.textContent?.trim() ||
    doc.querySelector('title')?.textContent?.trim() ||
    'Live Chapter';

  const container =
    doc.querySelector('article') ||
    doc.querySelector('main') ||
    doc.querySelector('.chapter-content, .entry-content, .reading-content, #chapter-content') ||
    doc.body;

  const pNodes = Array.from(container?.querySelectorAll('p') ?? []);
  const paragraphs = pNodes
    .map((p) => (p.textContent || '').replace(/\s+/g, ' ').trim())
    .filter((t) => t.length >= 2);

  const fallbackText =
    paragraphs.length > 0
      ? paragraphs
      : (container?.textContent || '')
          .split(/\n{2,}/)
          .map((s) => s.replace(/\s+/g, ' ').trim())
          .filter((s) => s.length >= 2);

  let nextUrl: string | undefined;
  let prevUrl: string | undefined;
  for (const a of Array.from(doc.querySelectorAll('a[href]'))) {
    const label = (a.textContent || '').trim().toLowerCase();
    const rel = (a.getAttribute('rel') || '').toLowerCase();
    const href = a.getAttribute('href') || '';
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) continue;
    try {
      const abs = new URL(href, chapterUrl).toString();
      if (!nextUrl && (rel === 'next' || /\bnext\b|next chapter|→|»/i.test(label))) {
        nextUrl = abs;
      }
      if (!prevUrl && (rel === 'prev' || /\bprev(ious)?\b|prev chapter|←|«/i.test(label))) {
        prevUrl = abs;
      }
    } catch {
      // ignore invalid URL
    }
  }

  return {
    title,
    paragraphs: fallbackText.length > 0 ? fallbackText : ['No readable chapter text found on this page.'],
    nextUrl,
    prevUrl,
  };
}

/**
 * Streams a remote `.epub` directly into an in-memory ArrayBuffer without writing
 * any bytes to IndexedDB (`localVault.ts`). Caller unpacks with JSZip and releases on close.
 */
/**
 * Adapter-powered streaming helpers for MangaReader and EpubReader so ALL 15
 * built-in sources stream cleanly without touching disk storage.
 */
function buildPseudoSourceResultFromBook(book: LibraryBook): SourceSearchResult {
  const srcId = book.sourceId || (book.mangadexMangaId ? 'mangadex' : '');
  const adapter = getBuiltinAdapter(srcId);
  return {
    id: book.id,
    sourceId: srcId,
    sourceName: adapter?.name || srcId,
    title: book.title,
    author: book.author,
    category: adapter?.category || (book.kind === 'manga' ? 'manga' : book.kind === 'audiobook' ? 'audiobooks' : 'ebooks'),
    kind: book.kind,
    format: book.format,
    coverUrl: book.coverImageUrl,
    pageUrl: book.sourceUrl || book.streamUrl,
    downloadUrl: book.streamUrl || book.sourceUrl,
    externalId:
      book.mangadexMangaId ||
      book.archiveIdentifier ||
      book.id.replace(
        /^(?:vault-|stream-)?(?:ia-audio-|ia-text-|librivox-ia-|librivox-|gutenberg-|ol-|se-|ws-)?/,
        ''
      ),
    audioRssUrl: book.audioRssUrl,
  };
}

export async function fetchAdapterChapters(book: LibraryBook): Promise<SourceChapter[]> {
  const srcId = book.sourceId || (book.mangadexMangaId ? 'mangadex' : '');
  const adapter = getBuiltinAdapter(srcId);
  if (!adapter?.getChapters) return [];
  return adapter.getChapters(buildPseudoSourceResultFromBook(book));
}

export async function fetchAdapterStreamPages(
  sourceId: string,
  chapter: SourceChapter
): Promise<string[]> {
  const adapter = getBuiltinAdapter(sourceId);
  if (!adapter?.getStreamPages) return [];
  return adapter.getStreamPages(chapter);
}

export async function fetchAdapterChapterHtml(
  sourceId: string,
  chapter: SourceChapter
): Promise<{ title: string; html: string; paragraphs: string[] }> {
  const adapter = getBuiltinAdapter(sourceId);
  if (!adapter?.getChapterHtml) {
    throw new Error(`No live chapter reader available for source "${sourceId}"`);
  }
  const html = await adapter.getChapterHtml(chapter);
  return {
    title: chapter.title,
    html,
    paragraphs: htmlToParagraphs(html),
  };
}

async function packWebNovelChaptersToEpub(
  title: string,
  author: string,
  chapters: Array<{ title: string; html: string }>
): Promise<Blob> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  );

  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const manifestItems: string[] = [];
  const spineItems: string[] = [];

  chapters.forEach((ch, idx) => {
    const fileId = `ch${idx + 1}`;
    const fileName = `ch${idx + 1}.xhtml`;
    manifestItems.push(`<item id="${fileId}" href="${fileName}" media-type="application/xhtml+xml"/>`);
    spineItems.push(`<itemref idref="${fileId}"/>`);
    zip.file(
      `OEBPS/${fileName}`,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>${esc(ch.title)}</title></head>
<body><h1>${esc(ch.title)}</h1>${ch.html}</body>
</html>`
    );
  });

  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${esc(title)}</dc:title>
    <dc:creator>${esc(author)}</dc:creator>
    <dc:language>en</dc:language>
    <dc:identifier id="bookid">nocturne-${Date.now()}</dc:identifier>
  </metadata>
  <manifest>${manifestItems.join('\n')}</manifest>
  <spine>${spineItems.join('\n')}</spine>
</package>`
  );

  return zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip' });
}

export async function fetchRemoteEpubArrayBuffer(book: LibraryBook): Promise<{
  buffer: ArrayBuffer;
  contentType: string;
} | null> {
  let targetUrl = book.streamUrl || book.sourceUrl;
  let customHeaders: Record<string, string> | undefined;

  const adapter = book.sourceId ? getBuiltinAdapter(book.sourceId) : undefined;
  if (adapter?.getDownloadUrl) {
    try {
      const resolved = await adapter.getDownloadUrl(buildPseudoSourceResultFromBook(book));
      if (resolved.url) {
        targetUrl = resolved.url;
        customHeaders = resolved.headers;
      }
    } catch {
      // fall through to direct streamUrl
    }
  }

  if (!targetUrl && book.archiveIdentifier) {
    targetUrl = (await resolveArchiveDownloadUrl(book.archiveIdentifier, 'EPUB')) ?? undefined;
  }
  if (!targetUrl) return null;

  let referer: string | undefined;
  try {
    referer = `${new URL(targetUrl).origin}/`;
  } catch {
    referer = undefined;
  }

  let res = await sourceFetch(targetUrl, {
    method: 'GET',
    headers: customHeaders,
    referer,
    accept: 'application/epub+zip,application/octet-stream,*/*;q=0.8',
    timeoutMs: 25000,
  });
  if (!res.ok && book.archiveIdentifier) {
    const resolved = await resolveArchiveDownloadUrl(book.archiveIdentifier, 'EPUB');
    if (resolved && resolved !== targetUrl) {
      targetUrl = resolved;
      res = await sourceFetch(targetUrl, {
        method: 'GET',
        headers: customHeaders,
        accept: 'application/epub+zip,application/octet-stream,*/*;q=0.8',
        timeoutMs: 25000,
      });
    }
  }
  if (!res.ok) {
    throw new SourceHttpError(targetUrl, res.status, res.statusText);
  }
  const contentType = res.headers.get('content-type') || 'application/epub+zip';
  const buffer = await res.arrayBuffer();
  return { buffer, contentType };
}

async function fetchServerAudiobooks(primaryUrl?: string): Promise<LibraryBook[]> {
  const libsResp = await companionProxy<{
    libraries?: Array<{ id: string; name: string; mediaType?: string }>;
  }>('audiobookshelf', { method: 'GET', path: '/api/libraries' }, primaryUrl);

  if (!libsResp?.ok || !libsResp.data?.libraries) return [];
  const bookLibs = libsResp.data.libraries.filter(
    (l) => !l.mediaType || l.mediaType === 'book'
  );

  const allAudio: LibraryBook[] = [];
  for (const lib of bookLibs.slice(0, 3)) {
    const itemsResp = await companionProxy<{
      results?: Array<{
        id: string;
        size?: number;
        media?: {
          duration?: number;
          numChapters?: number;
          metadata?: {
            title?: string;
            authorName?: string;
            description?: string;
            publishedYear?: string;
          };
        };
      }>;
    }>(
      'audiobookshelf',
      { method: 'GET', path: `/api/libraries/${encodeURIComponent(lib.id)}/items` },
      primaryUrl
    );

    if (!itemsResp?.ok || !Array.isArray(itemsResp.data?.results)) continue;
    for (const item of itemsResp.data.results) {
      const meta = item.media?.metadata;
      const title = meta?.title || 'Untitled Audiobook';
      const author = meta?.authorName || 'Unknown Narrator';
      const durationSeconds = Math.round(item.media?.duration ?? 0);
      const hrs = Math.floor(durationSeconds / 3600);
      const mins = Math.floor((durationSeconds % 3600) / 60);
      const sizeMb = item.size ? +(item.size / (1024 * 1024)).toFixed(1) : 0;
      const coverImageUrl =
        (await buildCompanionMediaUrl(
          'audiobookshelf',
          `/api/items/${encodeURIComponent(item.id)}/cover`,
          primaryUrl
        )) ?? undefined;

      allAudio.push({
        id: `abs-${item.id}`,
        audiobookshelfItemId: item.id,
        title,
        author,
        kind: 'audiobook',
        format: 'M4B',
        sizeLabel: sizeMb > 0 ? `${Math.round(sizeMb)} MB` : 'Stream',
        sizeMb,
        durationLabel: durationSeconds > 0 ? `${hrs}h ${String(mins).padStart(2, '0')}m` : undefined,
        durationSeconds: durationSeconds || undefined,
        currentSeconds: 0,
        currentChapter: 1,
        totalChapters: item.media?.numChapters ?? 1,
        progress: 0,
        statusLabel: 'NEW',
        coverTheme: pickCoverTheme(title),
        coverImageUrl,
        location: 'server',
        cachedLocally: false,
        bitrate: '128kbps',
        synopsis: meta?.description || `Streamed from Audiobookshelf (${lib.name}).`,
        year: Number(meta?.publishedYear) || 0,
        lastOpenedAt: 0,
        serviceSource: 'audiobookshelf',
      });
    }
  }
  return allAudio;
}

async function fetchServerReadarrBooks(primaryUrl: string): Promise<LibraryBook[]> {
  const resp = await companionProxy<
    Array<{
      id: number;
      title?: string;
      authorTitle?: string;
      author?: { authorName?: string };
      overview?: string;
      releaseDate?: string;
      statistics?: { sizeOnDisk?: number };
    }>
  >('readarr', { method: 'GET', path: '/api/v1/book' }, primaryUrl);

  if (!resp?.ok || !Array.isArray(resp.data)) return [];
  return resp.data.slice(0, 100).map((b) => {
    const title = b.title || 'Untitled Book';
    const author = b.author?.authorName || b.authorTitle || 'Unknown Author';
    const sizeMb = b.statistics?.sizeOnDisk
      ? +(b.statistics.sizeOnDisk / (1024 * 1024)).toFixed(1)
      : 0;
    return {
      id: `readarr-book-${b.id}`,
      title,
      author,
      kind: 'book',
      format: 'EPUB',
      sizeLabel: sizeMb > 0 ? `${sizeMb >= 10 ? Math.round(sizeMb) : sizeMb} MB` : 'Server',
      sizeMb,
      progress: 0,
      statusLabel: 'NEW',
      coverTheme: pickCoverTheme(title),
      location: 'server',
      cachedLocally: false,
      synopsis: b.overview || 'Managed by Readarr on your Power of Simple Home Server.',
      year: b.releaseDate ? new Date(b.releaseDate).getFullYear() || 0 : 0,
      lastOpenedAt: 0,
      serviceSource: 'readarr',
    };
  });
}

async function fetchServerKomgaManga(primaryUrl: string): Promise<LibraryBook[]> {
  const resp = await companionProxy<{
    content?: Array<{
      id: string;
      name?: string;
      booksCount?: number;
      metadata?: { title?: string; summary?: string };
    }>;
  }>('komga', { method: 'GET', path: '/api/v1/series', params: { size: 50 } }, primaryUrl);

  if (!resp?.ok || !Array.isArray(resp.data?.content)) return [];
  const results: LibraryBook[] = [];
  for (const s of resp.data.content) {
    const title = s.metadata?.title || s.name || 'Untitled Manga';
    const coverImageUrl =
      (await buildCompanionMediaUrl(
        'komga',
        `/api/v1/series/${encodeURIComponent(s.id)}/thumbnail`,
        primaryUrl
      )) ?? undefined;
    results.push({
      id: `komga-${s.id}`,
      komgaSeriesId: s.id,
      title,
      author: 'Komga Library',
      kind: 'manga',
      format: 'CBZ',
      sizeLabel: s.booksCount ? `${s.booksCount} vols` : 'Server',
      sizeMb: 0,
      progress: 0,
      statusLabel: 'NEW',
      coverTheme: pickCoverTheme(title),
      coverImageUrl,
      location: 'server',
      cachedLocally: false,
      synopsis: s.metadata?.summary || 'Hosted on Komga via your Power of Simple Home Server.',
      year: 0,
      lastOpenedAt: 0,
      serviceSource: 'komga',
    });
  }
  return results;
}

async function fetchServerKavitaLibrary(primaryUrl?: string): Promise<LibraryBook[]> {
  const [libsResp, seriesResp] = await Promise.all([
    companionProxy<Array<{ id: number; name?: string; type?: number }>>(
      'kavita',
      { method: 'GET', path: '/api/Library/libraries' },
      primaryUrl
    ),
    companionProxy<
      Array<{
        id: number;
        name?: string;
        localizedName?: string;
        originalName?: string;
        format?: number;
        libraryId?: number;
        pages?: number;
      }>
    >(
      'kavita',
      { method: 'POST', path: '/api/Series/v2', params: { pageNumber: 1, pageSize: 100 }, body: {} },
      primaryUrl
    ),
  ]);

  if (!seriesResp?.ok || !Array.isArray(seriesResp.data)) return [];
  const libMap = new Map<number, { name: string; type: number }>();
  if (libsResp?.ok && Array.isArray(libsResp.data)) {
    for (const l of libsResp.data) {
      libMap.set(l.id, { name: l.name || 'Kavita', type: l.type ?? 0 });
    }
  }

  return Promise.all(
    seriesResp.data.map(async (s) => {
      const lib = s.libraryId !== undefined ? libMap.get(s.libraryId) : undefined;
      // Kavita LibraryType: 2 = Book, 3 = LightNovel; MangaFormat: 3 = Epub, 4 = Pdf
      const isBookLib = lib?.type === 2 || lib?.type === 3;
      const isPdf = s.format === 4;
      const isEpub = s.format === 3 || (isBookLib && s.format !== 0 && s.format !== 1 && !isPdf);
      const kind: MediaKind = isEpub || isPdf ? 'book' : 'manga';
      const format: FileFormat = isPdf ? 'PDF' : isEpub ? 'EPUB' : 'CBZ';
      const title = s.name || s.localizedName || s.originalName || 'Untitled Series';
      const coverImageUrl =
        (await buildCompanionMediaUrl(
          'kavita',
          `/api/Image/series-cover?seriesId=${encodeURIComponent(String(s.id))}`,
          primaryUrl
        )) ?? undefined;

      return {
        id: `kavita-${s.id}`,
        kavitaSeriesId: String(s.id),
        title,
        author: lib?.name || 'Kavita Library',
        kind,
        format,
        sizeLabel: 'Server Stream',
        sizeMb: 0,
        currentChapter: 1,
        totalChapters: Math.max(1, s.pages ?? 1),
        progress: 0,
        statusLabel: 'ONLINE',
        coverTheme: 'akira',
        coverImageUrl,
        location: 'stream',
        storageMode: 'stream',
        cachedLocally: false,
        synopsis: `Hosted on Kavita (${lib?.name || 'Home Server'}) via Power of Simple.`,
        year: new Date().getFullYear(),
        lastOpenedAt: Date.now(),
        serviceSource: 'kavita',
      } satisfies LibraryBook;
    })
  );
}

export const libraryService: LibraryService = {
  async getLibrary(isServerConnected = false) {
    const [vaultBooks, lsBooks] = await Promise.all([
      listVaultBooks(),
      Promise.resolve(loadLocalJson<LibraryBook[]>(LOCAL_LIBRARY_KEY, [])),
    ]);
    const localBooks = dedupeLibraryBooks([...vaultBooks, ...lsBooks]).filter(
      (b) => !isLibraryBookDeletedTombstone(b)
    );

    const serverState = loadServerServicesState();
    const directKavita = hasDirectServiceConfig('kavita', serverState);
    const directAbs = hasDirectServiceConfig('audiobookshelf', serverState);

    let primaryUrl: string | undefined;
    const configuredHome = new Set<string>();
    if (isServerConnected) {
      const primary = await getPrimaryServer();
      if (primary) {
        primaryUrl = primary.server_url;
        const services = await fetchCompanionServices(primary.server_url);
        for (const s of services) {
          if (s.configured) configuredHome.add(s.id);
        }
      }
    }

    const tasks: Promise<LibraryBook[]>[] = [];
    // Library & Reading Servers: Audiobookshelf (audiobooks) and Kavita (ebooks & manga)
    if (directAbs || configuredHome.has('audiobookshelf')) {
      tasks.push(fetchServerAudiobooks(primaryUrl));
    }
    if (directKavita || configuredHome.has('kavita')) {
      tasks.push(fetchServerKavitaLibrary(primaryUrl));
    }
    if (primaryUrl && configuredHome.has('komga')) {
      tasks.push(fetchServerKomgaManga(primaryUrl));
    }
    if (primaryUrl && configuredHome.has('readarr')) {
      tasks.push(fetchServerReadarrBooks(primaryUrl));
    }

    if (tasks.length === 0) {
      return localBooks;
    }

    const serverBooks = (await Promise.all(tasks))
      .flat()
      .filter((b) => !isLibraryBookDeletedTombstone(b));
    return dedupeLibraryBooks([...localBooks, ...serverBooks]);
  },

  saveLocalLibrary(books: LibraryBook[]) {
    const persistable = books
      .filter(
        (b) =>
          b.location === 'local' ||
          b.location === 'stream' ||
          b.storageMode === 'stream' ||
          b.cachedLocally
      )
      .map((b) => ({
        ...b,
        // Never duplicate heavy parsed chapters into localStorage
        chapters: undefined,
      }));
    saveLocalJson(LOCAL_LIBRARY_KEY, persistable);
  },

  async getSeries(books = []) {
    const bySeries = new Map<string, LibraryBook[]>();
    for (const b of books) {
      if (!b.seriesId) continue;
      const list = bySeries.get(b.seriesId) ?? [];
      list.push(b);
      bySeries.set(b.seriesId, list);
    }
    const result: SeriesCollection[] = [];
    bySeries.forEach((items, id) => {
      const first = items[0];
      result.push({
        id,
        title: first.title,
        author: first.author,
        totalVolumes: items.length,
        completedVolumes: items.filter((i) => i.progress >= 100).length,
        format: first.format,
        coverTheme: first.coverTheme,
        description: first.synopsis,
        volumeIds: items.map((i) => i.id),
      });
    });
    return result;
  },

  async createImportedBook(input) {
    const isAudio = input.format === 'M4B' || input.format === 'MP3';
    const isManga = input.format === 'CBZ' || input.format === 'CBR';
    const sizeMb = input.file
      ? +(input.file.size / (1024 * 1024)).toFixed(2)
      : input.sizeMb ?? (isAudio ? 480 : isManga ? 132 : 3.6);

    let title = input.title;
    let author = input.author;
    let synopsis = `Imported ${input.format} file stored locally in your Nocturne on-device vault.`;
    let coverDataUrl: string | undefined;
    let chapters: LibraryBook['chapters'] | undefined;
    let totalChapters: number | undefined;
    let durationSeconds: number | undefined;
    let durationLabel: string | undefined;

    if (input.file) {
      if (input.format === 'EPUB') {
        try {
          const parsed = await parseEpubBlob(input.file, input.title);
          title = parsed.title || title;
          author = parsed.author || author;
          synopsis = parsed.description || synopsis;
          coverDataUrl = parsed.coverDataUrl;
          chapters = parsed.chapters.map(({ id, title: chTitle, paragraphs, isImageHeavy }) => ({
            id,
            title: chTitle,
            paragraphs,
            isImageHeavy,
          }));
          totalChapters = parsed.chapters.length;
          parsed.blobUrls.forEach((u) => URL.revokeObjectURL(u));
        } catch {
          // Leave chapters undefined so reader can surface real parse error if invalid
        }
      } else if (isManga && input.format === 'CBZ') {
        try {
          const inspected = await inspectCbzBlob(input.file);
          coverDataUrl = inspected.coverDataUrl;
          totalChapters = inspected.pageNames.length;
        } catch {
          // ignore
        }
      } else if (isAudio) {
        const [secs, audioCover] = await Promise.all([
          probeAudioDurationSeconds(input.file),
          extractAudioCoverDataUrl(input.file).catch(() => undefined),
        ]);
        if (audioCover) coverDataUrl = audioCover;
        if (secs > 0) {
          durationSeconds = secs;
          const hrs = Math.floor(secs / 3600);
          const mins = Math.floor((secs % 3600) / 60);
          durationLabel = hrs > 0 ? `${hrs}h ${String(mins).padStart(2, '0')}m` : `${mins}m`;
        }
      }
    }

    const created: LibraryBook = {
      id: `lib-import-${Date.now()}`,
      title,
      author,
      kind: isAudio ? 'audiobook' : isManga ? 'manga' : 'book',
      format: input.format,
      sizeLabel: `${sizeMb >= 10 ? Math.round(sizeMb) : sizeMb.toFixed(1)} MB`,
      sizeMb,
      durationLabel,
      durationSeconds,
      currentSeconds: isAudio ? 0 : undefined,
      currentChapter: 1,
      totalChapters,
      progress: 0,
      statusLabel: 'NEW',
      coverTheme: input.coverTheme ?? pickCoverTheme(title),
      coverImageUrl: coverDataUrl,
      location: 'local',
      cachedLocally: true,
      bitrate: isAudio ? '128kbps' : undefined,
      synopsis,
      year: new Date().getFullYear(),
      lastOpenedAt: Date.now(),
      chapters,
      serviceSource: 'local',
    };

    await saveVaultBook(created, input.file, coverDataUrl).catch(() => {});
    const existing = loadLocalJson<LibraryBook[]>(LOCAL_LIBRARY_KEY, []);
    // Strip heavy chapters and data-URI covers from localStorage copy since IndexedDB holds the full file & metadata
    const compactCopy: LibraryBook = {
      ...created,
      chapters: undefined,
      coverImageUrl:
        created.coverImageUrl && /^https?:\/\//i.test(created.coverImageUrl)
          ? created.coverImageUrl
          : undefined,
    };
    saveLocalJson(LOCAL_LIBRARY_KEY, dedupeLibraryBooks([compactCopy, ...existing]));
    return created;
  },

  async syncLibrary(mode) {
    await backfillVaultCovers().catch(() => 0);
    const books = await libraryService.getLibrary(mode === 'connected');
    return { syncedAt: Date.now(), books };
  },
};

export interface QueueService {
  getQueue(isServerConnected?: boolean): Promise<QueueItem[]>;
  getLastQueueError(): string | null;
  saveLocalQueue(items: QueueItem[]): void;
  toggleServerTransfer(item: QueueItem): Promise<void>;
  cancelServerTransfer(item: QueueItem): Promise<void>;
  buildQueueItem(
    item: DiscoverItem,
    origin: QueueOrigin,
    hasActiveDownload: boolean,
    releaseOverride?: SourceReleaseOption
  ): QueueItem;
}

let lastServerQueueError: string | null = null;

export const queueService: QueueService = {
  getLastQueueError() {
    return lastServerQueueError;
  },

  async getQueue(isServerConnected = false) {
    const localQueue = loadLocalJson<QueueItem[]>(LOCAL_QUEUE_KEY, []);
    const directQbit = hasDirectServiceConfig('qbittorrent');

    if (!isServerConnected && !directQbit) {
      lastServerQueueError = null;
      return localQueue;
    }

    let primaryServerUrl: string | undefined;
    let qbitConfigured = directQbit;

    if (!directQbit && isServerConnected) {
      const primary = await getPrimaryServer();
      if (!primary) return localQueue;
      primaryServerUrl = primary.server_url;
      const services = await fetchCompanionServices(primary.server_url);
      const configured = new Set(services.filter((s) => s.configured).map((s) => s.id));
      qbitConfigured = configured.has('qbittorrent');
    }

    const serverQueue: QueueItem[] = [];

    if (qbitConfigured) {
      const qbResp = await companionProxy<
        Array<{
          hash: string;
          name: string;
          size?: number;
          progress?: number;
          dlspeed?: number;
          eta?: number;
          num_seeds?: number;
          state?: string;
        }>
      >('qbittorrent', { method: 'GET', path: '/api/v2/torrents/info' }, primaryServerUrl);

      if (qbResp?.ok && Array.isArray(qbResp.data)) {
        lastServerQueueError = null;
        for (const t of qbResp.data) {
          const sizeMb = t.size ? +(t.size / (1024 * 1024)).toFixed(1) : 0;
          const pct = Math.min(100, Math.round((t.progress ?? 0) * 100));
          const stateStr = String(t.state ?? '').toLowerCase();
          const status: QueueItem['status'] =
            pct >= 100
              ? 'completed'
              : stateStr.includes('paused') || stateStr.includes('stopped')
                ? 'paused'
                : stateStr.includes('queued')
                  ? 'queued'
                  : 'downloading';
          const lowerName = t.name.toLowerCase();
          const format: FileFormat = lowerName.includes('.m4b')
            ? 'M4B'
            : lowerName.includes('.mp3')
              ? 'MP3'
              : lowerName.includes('.cbz')
                ? 'CBZ'
                : lowerName.includes('.pdf')
                  ? 'PDF'
                  : 'EPUB';
          const kind =
            format === 'M4B' || format === 'MP3'
              ? 'audiobook'
              : format === 'CBZ'
                ? 'manga'
                : 'book';

          serverQueue.push({
            id: `qb-${t.hash}`,
            title: t.name,
            author: 'qBittorrent · Home Server',
            kind,
            format,
            sizeLabel: sizeMb > 0 ? `${Math.round(sizeMb)} MB` : '—',
            sizeMb,
            sourceName: 'qBittorrent (VPN)',
            origin: 'server',
            seeds: t.num_seeds ?? 0,
            status,
            progress: pct,
            speedMbps: t.dlspeed ? +((t.dlspeed / (1024 * 1024)).toFixed(2)) : 0,
            etaLabel:
              status === 'completed'
                ? 'Completed'
                : t.eta && t.eta > 0 && t.eta < 8640000
                  ? `${Math.ceil(t.eta / 60)}m left`
                  : 'Syncing',
            coverTheme: pickCoverTheme(t.name),
          });
        }
      } else {
        lastServerQueueError = describeProxyFailure('qBittorrent', qbResp);
      }
    } else {
      lastServerQueueError = null;
    }

    return [...localQueue, ...serverQueue];
  },

  saveLocalQueue(items: QueueItem[]) {
    const localOnly = items.filter((i) => i.origin === 'device' || i.status === 'requested');
    saveLocalJson(LOCAL_QUEUE_KEY, localOnly);
  },

  async toggleServerTransfer(item: QueueItem) {
    if (!item.id.startsWith('qb-')) return;
    const hash = item.id.slice(3);
    // qBittorrent v5.0+ renamed /resume and /pause to /start and /stop; support both v5 and v4
    const v5Endpoint =
      item.status === 'paused' ? '/api/v2/torrents/start' : '/api/v2/torrents/stop';
    const v4Endpoint =
      item.status === 'paused' ? '/api/v2/torrents/resume' : '/api/v2/torrents/pause';

    let res = await companionProxy('qbittorrent', {
      method: 'POST',
      path: v5Endpoint,
      body: { hashes: hash },
      contentType: 'application/x-www-form-urlencoded',
    });
    if (res && res.status_code === 404) {
      res = await companionProxy('qbittorrent', {
        method: 'POST',
        path: v4Endpoint,
        body: { hashes: hash },
        contentType: 'application/x-www-form-urlencoded',
      });
    }
    if (!res?.ok) {
      throw new Error(describeProxyFailure('qBittorrent', res));
    }
  },

  async cancelServerTransfer(item: QueueItem) {
    if (!item.id.startsWith('qb-')) return;
    const hash = item.id.slice(3);
    const res = await companionProxy('qbittorrent', {
      method: 'POST',
      path: '/api/v2/torrents/delete',
      body: { hashes: hash, deleteFiles: 'false' },
      contentType: 'application/x-www-form-urlencoded',
    });
    if (!res?.ok) {
      throw new Error(describeProxyFailure('qBittorrent', res));
    }
  },

  buildQueueItem(item, origin, hasActiveDownload, releaseOverride) {
    const chosenFormat = releaseOverride?.format ?? item.format;
    const chosenSizeLabel = releaseOverride?.sizeLabel ?? item.sizeLabel;
    const chosenSizeMb = releaseOverride?.sizeMb ?? item.sizeMb;
    const chosenSourceName = releaseOverride?.sourceName ?? item.sourceName;
    const chosenSeeds = releaseOverride?.seeds ?? item.seeds;
    const chosenUrl = releaseOverride?.magnetUrl || releaseOverride?.downloadUrl || item.downloadUrl;

    return {
      id: `q-${item.id}-${Date.now()}`,
      discoverId: item.id,
      title: item.title,
      author: item.author,
      kind: item.kind,
      format: chosenFormat,
      sizeLabel: chosenSizeLabel,
      sizeMb: chosenSizeMb,
      sourceName: chosenSourceName,
      origin,
      seeds: chosenSeeds,
      status: hasActiveDownload ? 'queued' : 'downloading',
      progress: 0,
      speedMbps: 0,
      etaLabel: hasActiveDownload ? 'Queued' : 'Starting...',
      coverTheme: item.coverTheme,
      coverImageUrl: item.coverImageUrl,
      downloadUrl: chosenUrl,
      magnetUrl: releaseOverride?.magnetUrl,
      sourceTier: releaseOverride?.sourceTier ?? item.sourceTier,
    };
  },
};

export async function resolveArchiveDownloadUrl(
  identifier: string,
  preferredFormat: FileFormat,
  signal?: AbortSignal
): Promise<string | null> {
  try {
    const res = await nativeFetchWithTimeout(
      `https://archive.org/metadata/${encodeURIComponent(identifier)}/files`,
      { method: 'GET', signal },
      10000
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      result?: Array<{ name?: string; format?: string }>;
    };
    const files = data.result ?? [];
    const pick = (ext: string) =>
      files.find((f) => (f.name || '').toLowerCase().endsWith(ext));

    const matched =
      preferredFormat === 'MP3' || preferredFormat === 'M4B'
        ? pick('.m4b') || pick('_64kb.mp3') || pick('_128kb.mp3') || pick('.mp3')
        : preferredFormat === 'PDF'
          ? pick('.pdf') || pick('.epub')
          : pick('.epub') || pick('.pdf');

    if (!matched?.name) return null;
    return `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(matched.name)}`;
  } catch {
    return null;
  }
}

export async function resolveLibriVoxTracks(
  rssUrl: string,
  signal?: AbortSignal
): Promise<{
  firstUrl: string;
  tracks: Array<{ id: string; title: string; start: number; end: number; streamUrl: string }>;
} | null> {
  try {
    const res = await sourceFetch(rssUrl, {
      method: 'GET',
      accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      timeoutMs: 10000,
      signal,
    });
    if (!res.ok) return null;
    const xml = await res.text();
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const items = Array.from(doc.querySelectorAll('item'));
    const tracks: Array<{ id: string; title: string; start: number; end: number; streamUrl: string }> = [];
    for (let i = 0; i < items.length; i += 1) {
      const el = items[i];
      const url = el.querySelector('enclosure')?.getAttribute('url');
      if (!url || !/^https?:\/\//i.test(url)) continue;
      const title = el.querySelector('title')?.textContent?.trim() || `Chapter ${i + 1}`;
      tracks.push({
        id: `lv-ch-${i + 1}`,
        title,
        start: 0,
        end: 0,
        streamUrl: url,
      });
    }
    if (tracks.length === 0) return null;
    return { firstUrl: tracks[0].streamUrl, tracks };
  } catch {
    return null;
  }
}

async function resolveLibriVoxFirstMp3(
  rssUrl: string,
  signal?: AbortSignal
): Promise<{ mp3Url: string; trackCount: number } | null> {
  const res = await resolveLibriVoxTracks(rssUrl, signal);
  if (!res) return null;
  return { mp3Url: res.firstUrl, trackCount: res.tracks.length };
}

async function validateDownloadedBlob(
  blob: Blob,
  contentType: string,
  format: FileFormat
): Promise<{ valid: boolean; reason?: string }> {
  const lowerCt = contentType.toLowerCase();
  if (lowerCt.includes('text/html') || lowerCt.includes('application/xhtml+xml')) {
    return { valid: false, reason: `Mirror returned HTML (${contentType}) instead of ${format}` };
  }
  if (blob.size < 256) {
    return { valid: false, reason: `Downloaded ${format} file is empty or too small (${blob.size} bytes)` };
  }
  const headBuf = await blob.slice(0, 64).arrayBuffer();
  const bytes = new Uint8Array(headBuf);
  const headText = new TextDecoder('utf-8', { fatal: false }).decode(bytes).trimStart().toLowerCase();
  if (headText.startsWith('<!doctype') || headText.startsWith('<html') || headText.startsWith('<?xml')) {
    return { valid: false, reason: `Mirror returned an HTML/XML page instead of ${format}` };
  }

  if (format === 'EPUB' || format === 'CBZ') {
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b; // 'PK'
    if (!isZip) {
      return { valid: false, reason: `Invalid ${format} archive header (expected ZIP/PK)` };
    }
  } else if (format === 'PDF') {
    const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // '%PDF'
    if (!isPdf) {
      return { valid: false, reason: 'Invalid PDF file header' };
    }
  } else if (format === 'M4B') {
    const hasFtyp =
      bytes.length >= 8 &&
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70;
    if (!hasFtyp && !lowerCt.includes('audio/') && !lowerCt.includes('video/mp4')) {
      return { valid: false, reason: 'Invalid M4B/MP4 container header' };
    }
  } else if (format === 'MP3') {
    const isId3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
    const isSync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
    if (!isId3 && !isSync && !lowerCt.includes('audio/')) {
      return { valid: false, reason: 'Invalid MP3 audio header' };
    }
  }

  return { valid: true };
}

export async function executeDirectDownload(
  item: DiscoverItem,
  release: SourceReleaseOption | undefined,
  options: {
    signal?: AbortSignal;
    bookIdOverride?: string;
    onProgress: (progress: number, speedMbps: number, etaLabel: string) => void;
  }
): Promise<LibraryBook> {
  let format = release?.format ?? item.format;
  let blob: Blob | undefined;
  let coverDataUrl: string | undefined = item.coverImageUrl;
  let resolvedStreamUrl: string | undefined;
  let resolvedDurationSec: number | undefined;
  let resolvedTotalChapters: number | undefined;
  let resolvedAudioChapters: LibraryBook['audioChapters'];
  let downloadedChapterBlobs: Array<{ chapterIndex: number; blob: Blob; format: FileFormat }> = [];
  let totalDownloadedBytes = 0;

  const activeSourceId = release?.sourceId || item.sourceId;
  const builtinAdapter = getBuiltinAdapter(activeSourceId);

  // 1. Manga adapters (MangaDex, Weeb Central, MangaBat, MangaPill, MangaKatana):
  // fetch chapter page images with per-source Referer and bundle into a real .cbz archive
  if (
    item.mangadexMangaId ||
    release?.mangadexChapterId ||
    (builtinAdapter?.category === 'manga' && builtinAdapter.getChapters && builtinAdapter.getStreamPages)
  ) {
    let pageUrls: string[] = [];
    let imgHeaders: Record<string, string> | undefined;

    if (release?.mangadexChapterId) {
      options.onProgress(5, 0.5, 'Fetching chapter pages...');
      pageUrls = await fetchMangaDexChapterPages(release.mangadexChapterId);
      imgHeaders = { Referer: 'https://mangadex.org/' };
    } else if (builtinAdapter?.getChapters && builtinAdapter.getStreamPages) {
      options.onProgress(5, 0.5, `Fetching chapters from ${builtinAdapter.name}...`);
      const chapters = await builtinAdapter.getChapters(
        {
          id: item.id,
          sourceId: builtinAdapter.id,
          sourceName: builtinAdapter.name,
          title: item.title,
          author: item.author,
          category: 'manga',
          kind: 'manga',
          format: 'CBZ',
          pageUrl: release?.downloadUrl || item.downloadUrl,
          externalId: item.mangadexMangaId || item.foreignBookId,
        },
        options.signal
      );
      if (chapters.length === 0) {
        throw new Error(`No chapters found on ${builtinAdapter.name} for "${item.title}".`);
      }
      options.onProgress(10, 0.5, 'Fetching chapter pages...');
      pageUrls = await builtinAdapter.getStreamPages(chapters[0], options.signal);
      imgHeaders = chapters[0].headers || (builtinAdapter.imageReferer ? { Referer: builtinAdapter.imageReferer } : undefined);
    } else {
      const mangaId = item.mangadexMangaId || item.id.replace(/^mangadex-/, '');
      options.onProgress(5, 0.5, 'Fetching chapters...');
      const chapters = await fetchMangaDexChapters(mangaId);
      if (chapters.length === 0) {
        throw new Error('No English chapters found on MangaDex for this title.');
      }
      pageUrls = await fetchMangaDexChapterPages(chapters[0].id);
    }

    if (pageUrls.length === 0) {
      throw new Error(`No chapter pages returned for "${item.title}".`);
    }
    const zip = new JSZip();
    const started = performance.now();
    let totalBytes = 0;
    let downloadedPageCount = 0;
    for (let i = 0; i < pageUrls.length; i += 1) {
      if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const ref = imgHeaders?.Referer || getImageRefererForUrl(pageUrls[i], activeSourceId);
      const pageRes = await sourceFetch(pageUrls[i], {
        signal: options.signal,
        referer: ref,
        accept: IMAGE_ACCEPT_HEADER,
        timeoutMs: 20000,
      });
      if (!pageRes.ok) continue;
      const buf = await pageRes.arrayBuffer();
      if (buf.byteLength === 0) continue;
      downloadedPageCount += 1;
      totalBytes += buf.byteLength;
      const ext = pageUrls[i].split('.').pop()?.split('?')[0] || 'jpg';
      zip.file(`page_${String(i + 1).padStart(4, '0')}.${ext}`, buf);
      const pct = Math.min(95, Math.round(((i + 1) / pageUrls.length) * 90) + 5);
      const elapsedSec = Math.max(0.2, (performance.now() - started) / 1000);
      const mbps = +((totalBytes / (1024 * 1024)) / elapsedSec).toFixed(2);
      options.onProgress(pct, mbps, `Page ${i + 1}/${pageUrls.length}`);
    }
    if (downloadedPageCount === 0) {
      throw new Error(`Failed to download any manga page images for "${item.title}".`);
    }
    blob = await zip.generateAsync({ type: 'blob' });
    format = 'CBZ';
    const inspected = await inspectCbzBlob(blob).catch(() => null);
    if (inspected?.coverDataUrl) coverDataUrl = inspected.coverDataUrl;
    options.onProgress(100, 0, 'Saved');
  } else if (
    builtinAdapter?.category === 'novels' &&
    builtinAdapter.getChapters &&
    builtinAdapter.getChapterHtml &&
    !builtinAdapter.getDownloadUrl
  ) {
    // 2. Web Novel adapters: fetch chapter HTML and pack into an offline .epub
    options.onProgress(5, 0.3, `Loading chapters from ${builtinAdapter.name}...`);
    const chapters = await builtinAdapter.getChapters(
      {
        id: item.id,
        sourceId: builtinAdapter.id,
        sourceName: builtinAdapter.name,
        title: item.title,
        author: item.author,
        category: 'novels',
        kind: 'book',
        format: 'EPUB',
        pageUrl: release?.downloadUrl || item.downloadUrl,
        externalId: item.foreignBookId,
      },
      options.signal
    );
    if (chapters.length === 0) {
      throw new Error(`No readable chapters found on ${builtinAdapter.name}.`);
    }
    const batch = chapters.slice(0, 15);
    const packed: Array<{ title: string; html: string }> = [];
    for (let i = 0; i < batch.length; i += 1) {
      if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const html = await builtinAdapter.getChapterHtml(batch[i], options.signal);
      packed.push({ title: batch[i].title, html });
      const pct = Math.min(95, Math.round(((i + 1) / batch.length) * 85) + 10);
      options.onProgress(pct, 0.5, `Ch. ${i + 1}/${batch.length}`);
    }
    blob = await packWebNovelChaptersToEpub(item.title, item.author, packed);
    format = 'EPUB';
    resolvedTotalChapters = packed.length;
    options.onProgress(100, 0, 'Saved');
  } else {
    // Build ordered candidate mirrors (primary release first, then fallback releases from item)
    const candidates: SourceReleaseOption[] = [];
    const seenKeys = new Set<string>();
    const pushCandidate = (rel?: SourceReleaseOption) => {
      if (!rel) return;
      const key = `${rel.format}:${rel.downloadUrl ?? ''}:${rel.audioRssUrl ?? ''}:${rel.archiveIdentifier ?? ''}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        candidates.push(rel);
      }
    };
    pushCandidate(release);
    for (const rel of item.releases ?? []) {
      if (rel.sourceTier === 'direct' || rel.isDirect) pushCandidate(rel);
    }
    if (candidates.length === 0 && item.downloadUrl) {
      pushCandidate({
        id: `fallback-${item.id}`,
        sourceId: item.sourceId,
        sourceName: item.sourceName,
        sourceTier: 'direct',
        format: item.format,
        sizeLabel: item.sizeLabel,
        sizeMb: item.sizeMb,
        isDirect: true,
        downloadUrl: item.downloadUrl,
      });
    }

    const errors: string[] = [];
    for (const candidate of candidates) {
      if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      let candFormat = candidate.format;
      let url = candidate.downloadUrl;
      let downloadHeaders: Record<string, string> | undefined;

      try {
        // Resolve multi-chapter audiobook tracks when available
        const candAdapter = getBuiltinAdapter(candidate.sourceId);
        if (item.kind === 'audiobook' && (candidate.audioRssUrl || candAdapter?.getChapters)) {
          options.onProgress(4, 0.2, 'Resolving audiobook chapters...');
          let audioTracks: Array<{ id: string; title: string; start: number; end: number; streamUrl: string }> = [];
          if (candidate.audioRssUrl) {
            const rss = await resolveLibriVoxTracks(candidate.audioRssUrl, options.signal);
            if (rss?.tracks.length) audioTracks = rss.tracks;
          }
          if (audioTracks.length === 0 && candAdapter?.getChapters) {
            const chs = await candAdapter
              .getChapters(
                {
                  id: item.id,
                  sourceId: candAdapter.id,
                  sourceName: candAdapter.name,
                  title: item.title,
                  author: item.author,
                  category: 'audiobooks',
                  kind: 'audiobook',
                  format: candFormat,
                  downloadUrl: url,
                  pageUrl: url,
                  externalId:
                    candidate.archiveIdentifier ||
                    item.foreignBookId ||
                    item.id.replace(/^(?:vault-|stream-)?(?:ia-audio-|librivox-ia-|librivox-)?/, ''),
                  audioRssUrl: candidate.audioRssUrl,
                },
                options.signal
              )
              .catch(() => []);
            audioTracks = chs
              .filter((c) => Boolean(c.audioUrl || c.url))
              .map((c, idx) => ({
                id: c.id || `ch-${idx + 1}`,
                title: c.title || `Chapter ${idx + 1}`,
                start: 0,
                end: 0,
                streamUrl: (c.audioUrl || c.url)!,
              }));
          }

          if (audioTracks.length > 1) {
            const cappedTracks = audioTracks.slice(0, 60);
            const chapterBlobs: Array<{ chapterIndex: number; blob: Blob; format: FileFormat }> = [];
            const started = performance.now();
            let bytesSum = 0;

            for (let ti = 0; ti < cappedTracks.length; ti += 1) {
              if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
              const tr = cappedTracks[ti];
              const trFmt: FileFormat = tr.streamUrl.toLowerCase().endsWith('.m4b') ? 'M4B' : 'MP3';
              let trRef: string | undefined;
              try {
                trRef = `${new URL(tr.streamUrl).origin}/`;
              } catch {
                trRef = undefined;
              }
              const trRes = await sourceFetch(tr.streamUrl, {
                signal: options.signal,
                referer: trRef,
                accept: '*/*',
                timeoutMs: 60000,
              });
              if (!trRes.ok) {
                throw new Error(`${candidate.sourceName} (Ch. ${ti + 1}): HTTP ${trRes.status}`);
              }
              const trCt = trRes.headers.get('content-type') || 'audio/mpeg';
              const trBlob = await trRes.blob();
              const trVal = await validateDownloadedBlob(trBlob, trCt, trFmt);
              if (!trVal.valid) {
                throw new Error(`${candidate.sourceName} (Ch. ${ti + 1}): ${trVal.reason}`);
              }
              bytesSum += trBlob.size;
              chapterBlobs.push({ chapterIndex: ti, blob: trBlob, format: trFmt });
              const pct = Math.min(98, Math.round(((ti + 1) / cappedTracks.length) * 90) + 5);
              const elapsedSec = Math.max(0.2, (performance.now() - started) / 1000);
              const speedMbps = +((bytesSum / (1024 * 1024)) / elapsedSec).toFixed(2);
              options.onProgress(pct, speedMbps, `Track ${ti + 1}/${cappedTracks.length}`);
            }

            downloadedChapterBlobs = chapterBlobs;
            resolvedAudioChapters = cappedTracks;
            resolvedTotalChapters = cappedTracks.length;
            resolvedStreamUrl = cappedTracks[0].streamUrl;
            totalDownloadedBytes = bytesSum;
            blob = chapterBlobs[0].blob;
            format = chapterBlobs[0].format;
            options.onProgress(100, 0, 'Saved');
            break;
          }
        }

        // Resolve direct binary URL via dedicated built-in adapter (Standard Ebooks token, Wikisource UA, IA/OpenLibrary metadata, LibriVox RSS)
        if (candAdapter?.getDownloadUrl) {
          options.onProgress(5, 0.2, `Resolving ${candAdapter.name} download...`);
          const resolved = await candAdapter.getDownloadUrl(
            {
              id: item.id,
              sourceId: candAdapter.id,
              sourceName: candAdapter.name,
              title: item.title,
              author: item.author,
              category: candAdapter.category,
              kind: item.kind,
              format: candFormat,
              downloadUrl: url,
              pageUrl: url,
              externalId:
                candidate.archiveIdentifier ||
                item.foreignBookId ||
                item.id.replace(/^(?:vault-|stream-)?(?:ia-audio-|ia-text-|librivox-ia-|librivox-|gutenberg-|ol-|se-|ws-)?/, ''),
              audioRssUrl: candidate.audioRssUrl,
            },
            options.signal
          );
          if (resolved.url) {
            url = resolved.url;
            downloadHeaders = resolved.headers;
            if (resolved.format) {
              const upperFmt = resolved.format.toUpperCase();
              if (
                upperFmt === 'EPUB' ||
                upperFmt === 'PDF' ||
                upperFmt === 'M4B' ||
                upperFmt === 'MP3' ||
                upperFmt === 'CBZ' ||
                upperFmt === 'CBR'
              ) {
                candFormat = upperFmt;
              }
            }
            if (item.kind === 'audiobook') resolvedStreamUrl = resolved.url;
          }
        }

        // LibriVox RSS: resolve direct MP3 audio track from RSS enclosures
        if (candidate.audioRssUrl && (url === candidate.audioRssUrl || !url || url.includes('/rss/'))) {
          options.onProgress(5, 0.2, 'Resolving MP3 chapters...');
          const rssHit = await resolveLibriVoxFirstMp3(candidate.audioRssUrl, options.signal);
          if (rssHit) {
            url = rssHit.mp3Url;
            resolvedStreamUrl = rssHit.mp3Url;
            resolvedTotalChapters = rssHit.trackCount;
          }
        }

        // Internet Archive: resolve exact file URL when direct URL isn't populated yet
        if (!url && candidate.archiveIdentifier) {
          options.onProgress(5, 0.2, 'Resolving archive file...');
          const archiveUrl = await resolveArchiveDownloadUrl(
            candidate.archiveIdentifier,
            candFormat,
            options.signal
          );
          if (archiveUrl) {
            url = archiveUrl;
            if (item.kind === 'audiobook') resolvedStreamUrl = archiveUrl;
          }
        }

        if (!url) {
          errors.push(`${candidate.sourceName} (${candFormat}): no direct URL`);
          continue;
        }

        let urlReferer: string | undefined;
        try {
          urlReferer = `${new URL(url).origin}/`;
        } catch {
          urlReferer = undefined;
        }
        let res = await sourceFetch(url, {
          signal: options.signal,
          headers: downloadHeaders,
          referer: urlReferer,
          accept: '*/*',
          timeoutMs: 60000,
        });

        // If guessed Internet Archive filename returned 404, query IA metadata for the real filename
        if (!res.ok && candidate.archiveIdentifier) {
          const resolved = await resolveArchiveDownloadUrl(
            candidate.archiveIdentifier,
            candFormat,
            options.signal
          );
          if (resolved && resolved !== url) {
            url = resolved;
            if (item.kind === 'audiobook') resolvedStreamUrl = resolved;
            res = await sourceFetch(url, {
              signal: options.signal,
              accept: '*/*',
              timeoutMs: 60000,
            });
          }
        }

        if (!res.ok) {
          errors.push(`${candidate.sourceName} (${candFormat}): HTTP ${res.status}`);
          continue;
        }

        const contentType = res.headers.get('content-type') || 'application/octet-stream';
        const contentLength = Number(res.headers.get('content-length') || 0);
        const reader = res.body?.getReader();
        const started = performance.now();
        let candidateBlob: Blob;

        if (reader) {
          const chunks: Uint8Array[] = [];
          let received = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              received += value.byteLength;
              const elapsedSec = Math.max(0.2, (performance.now() - started) / 1000);
              const speedMbps = +((received / (1024 * 1024)) / elapsedSec).toFixed(2);
              const pct = contentLength > 0
                ? Math.min(99, Math.round((received / contentLength) * 100))
                : Math.min(95, Math.round((received / (2 * 1024 * 1024)) * 100));
              const eta = contentLength > 0 && speedMbps > 0
                ? `${Math.max(1, Math.ceil(((contentLength - received) / (1024 * 1024)) / speedMbps))}s left`
                : `${(received / (1024 * 1024)).toFixed(1)} MB`;
              options.onProgress(pct, speedMbps, eta);
            }
          }
          candidateBlob = new Blob(chunks as BlobPart[], { type: contentType });
        } else {
          candidateBlob = await res.blob();
        }

        const validation = await validateDownloadedBlob(candidateBlob, contentType, candFormat);
        if (!validation.valid) {
          errors.push(`${candidate.sourceName} (${candFormat}): ${validation.reason}`);
          continue;
        }

        blob = candidateBlob;
        format = candFormat;
        options.onProgress(100, 0, 'Saved');
        break;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        errors.push(
          `${candidate.sourceName} (${candFormat}): ${err instanceof Error ? err.message : 'Network error'}`
        );
      }
    }

    if (!blob) {
      throw new Error(
        errors.length > 0
          ? errors.join(' | ')
          : `No working download mirror found for "${item.title}".`
      );
    }
  }

  const sizeMb = +((totalDownloadedBytes > 0 ? totalDownloadedBytes : blob.size) / (1024 * 1024)).toFixed(2);
  let chapters: LibraryBook['chapters'];
  let totalChapters: number | undefined = resolvedTotalChapters;
  let title = item.title;
  let author = item.author;
  let synopsis = item.synopsis;

  if (format === 'EPUB') {
    try {
      const parsed = await parseEpubBlob(blob, item.title);
      title = parsed.title || title;
      author = parsed.author || author;
      synopsis = parsed.description || synopsis;
      chapters = parsed.chapters.map(({ id, title: chTitle, paragraphs, isImageHeavy }) => ({
        id,
        title: chTitle,
        paragraphs,
        isImageHeavy,
      }));
      totalChapters = parsed.chapters.length;
      if (parsed.coverDataUrl) coverDataUrl = parsed.coverDataUrl;
      parsed.blobUrls.forEach((u) => URL.revokeObjectURL(u));
    } catch {
      // Leave chapters undefined if EPUB parsing fails
    }
  } else if (format === 'CBZ') {
    const inspected = await inspectCbzBlob(blob).catch(() => null);
    if (inspected) {
      totalChapters = inspected.pageNames.length;
      if (inspected.coverDataUrl) coverDataUrl = inspected.coverDataUrl;
    }
  } else if (item.kind === 'audiobook' || format === 'MP3' || format === 'M4B') {
    const [secs, audioCover] = await Promise.all([
      probeAudioDurationSeconds(blob).catch(() => 0),
      extractAudioCoverDataUrl(blob).catch(() => undefined),
    ]);
    if (secs > 0) resolvedDurationSec = secs;
    if (audioCover) coverDataUrl = audioCover;
  }

  const savedBook: LibraryBook = {
    id: options.bookIdOverride || `vault-${item.id}`,
    title,
    author,
    kind: item.kind === 'manga' ? 'manga' : item.kind === 'audiobook' ? 'audiobook' : 'book',
    format,
    sizeLabel: `${sizeMb >= 10 ? Math.round(sizeMb) : sizeMb.toFixed(1)} MB`,
    sizeMb,
    durationLabel: item.durationLabel,
    durationSeconds: resolvedDurationSec,
    currentSeconds: item.kind === 'audiobook' ? 0 : undefined,
    currentChapter: 1,
    totalChapters,
    progress: 0,
    statusLabel: 'NEW',
    coverTheme: item.coverTheme,
    coverImageUrl: coverDataUrl,
    streamUrl: resolvedStreamUrl || release?.downloadUrl || item.downloadUrl,
    sourceId: release?.sourceId || item.sourceId,
    sourceUrl: release?.downloadUrl || release?.audioRssUrl || item.downloadUrl,
    audioRssUrl: release?.audioRssUrl,
    archiveIdentifier: release?.archiveIdentifier,
    location: 'local',
    storageMode: 'offline',
    cachedLocally: true,
    synopsis,
    year: item.year,
    lastOpenedAt: Date.now(),
    addedAt: Date.now(),
    updatedAt: Date.now(),
    chapters,
    audioChapters: resolvedAudioChapters,
    mangadexMangaId: item.mangadexMangaId,
    mangadexChapterId: release?.mangadexChapterId,
    serviceSource: item.sourceId === 'mangadex' ? 'mangadex' : 'local',
  };

  const mirroredPath = await mirrorBlobToDeviceFolder(title, format, blob).catch(() => null);
  if (mirroredPath) {
    savedBook.localFilePath = mirroredPath;
  }

  await saveVaultBook(savedBook, blob, coverDataUrl?.startsWith('data:') ? coverDataUrl : undefined);
  if (downloadedChapterBlobs.length > 0) {
    await saveAudioChapterBlobs(savedBook.id, downloadedChapterBlobs);
  }
  return savedBook;
}

export interface SuwayomiChapterInfo {
  id: number;
  title: string;
  chapterNumber?: number;
  downloaded?: boolean;
}

function extractGraphqlError(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const errors = (data as { errors?: Array<{ message?: string }> }).errors;
  if (Array.isArray(errors) && errors.length > 0) {
    const msg = errors[0]?.message;
    if (typeof msg === 'string' && msg.trim()) return msg.trim();
    return 'GraphQL error';
  }
  return undefined;
}

async function resolveSuwayomiMangaMatch(
  title: string,
  useGraphql: boolean
): Promise<string | undefined> {
  let list: Array<{ id: string; name?: string; lang?: string }> = [];
  if (useGraphql) {
    const gqlSources = await companionProxy<{
      data?: { sources?: { nodes?: Array<{ id: string; name?: string; lang?: string }> } };
    }>('suwayomi', {
      method: 'POST',
      path: '/api/graphql',
      body: { query: 'query { sources { nodes { id name lang } } }' },
    });
    list = gqlSources?.ok && Array.isArray(gqlSources.data?.data?.sources?.nodes)
      ? gqlSources.data.data.sources.nodes
      : [];
  } else {
    const sourcesResp = await companionProxy<
      Array<{ id: string; name?: string; lang?: string }>
    >('suwayomi', {
      method: 'GET',
      path: '/api/v1/source/list',
    });
    list = sourcesResp?.ok && Array.isArray(sourcesResp.data) ? sourcesResp.data : [];
  }

  const nonLocal = list.filter(
    (s) => String(s.id) !== '0' && String(s.name ?? '').toLowerCase() !== 'local source'
  );
  const preferred = nonLocal.filter((s) => !s.lang || s.lang === 'en' || s.lang === 'all');
  const candidates = (preferred.length > 0 ? preferred : nonLocal).slice(0, 8);
  if (candidates.length === 0) return undefined;

  const targetNorm = title.trim().toLowerCase();

  // Race candidate extensions in parallel so a single slow/broken extension never blocks matching
  return await new Promise<string | undefined>((resolve) => {
    let settled = false;
    let remaining = candidates.length;
    const finish = (value: string | undefined) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    for (const src of candidates) {
      const searchTask = (async (): Promise<string | undefined> => {
        let hits: Array<{ id: number; title?: string }> = [];
        if (useGraphql) {
          const searchResp = await companionProxy<{
            data?: { fetchSourceManga?: { mangas?: Array<{ id: number; title?: string }> } };
          }>('suwayomi', {
            method: 'POST',
            path: '/api/graphql',
            body: {
              query:
                'mutation FetchSourceManga($source: LongString!, $query: String!, $page: Int!) { fetchSourceManga(input: { source: $source, type: SEARCH, query: $query, page: $page }) { mangas { id title } } }',
              variables: { source: String(src.id), query: title, page: 1 },
            },
          });
          hits = searchResp?.ok && Array.isArray(searchResp.data?.data?.fetchSourceManga?.mangas)
            ? searchResp.data.data.fetchSourceManga.mangas
            : [];
        } else {
          const searchResp = await companionProxy<{
            mangaList?: Array<{ id: number; title?: string }>;
          }>('suwayomi', {
            method: 'GET',
            path: `/api/v1/source/${encodeURIComponent(src.id)}/search`,
            params: { searchTerm: title, pageNum: 1 },
          });
          hits = searchResp?.ok && Array.isArray(searchResp.data?.mangaList) ? searchResp.data.mangaList : [];
        }

        const exact =
          hits.find((m) => (m.title || '').trim().toLowerCase() === targetNorm) ??
          hits.find((m) => (m.title || '').trim().toLowerCase().includes(targetNorm)) ??
          hits[0];
        return exact ? String(exact.id) : undefined;
      })();

      withHardTimeout(searchTask, 9000, () => undefined)
        .then((matchedId) => {
          if (matchedId) finish(matchedId);
        })
        .catch(() => {
          // Ignore individual extension failure
        })
        .finally(() => {
          remaining -= 1;
          if (remaining <= 0) finish(undefined);
        });
    }
  });
}

async function fetchSuwayomiGraphqlChapters(
  numericMangaId: number
): Promise<Array<{ id: number; name?: string; chapterNumber?: number; isDownloaded?: boolean }>> {
  const chaptersResp = await companionProxy<{
    data?: {
      fetchChapters?: {
        chapters?: Array<{
          id: number;
          name?: string;
          chapterNumber?: number;
          isDownloaded?: boolean;
        }>;
      };
    };
    errors?: Array<{ message?: string }>;
  }>('suwayomi', {
    method: 'POST',
    path: '/api/graphql',
    body: {
      query:
        'mutation FetchChapters($mangaId: Int!) { fetchChapters(input: { mangaId: $mangaId }) { chapters { id name chapterNumber isDownloaded } } }',
      variables: { mangaId: numericMangaId },
    },
  });
  const fetched =
    chaptersResp?.ok && Array.isArray(chaptersResp.data?.data?.fetchChapters?.chapters)
      ? chaptersResp.data.data.fetchChapters.chapters
      : [];
  if (fetched.length > 0) return fetched;

  // Fallback to cached chapters in Suwayomi DB if online fetch returned empty or errored
  const cachedResp = await companionProxy<{
    data?: {
      manga?: {
        chapters?: {
          nodes?: Array<{
            id: number;
            name?: string;
            chapterNumber?: number;
            isDownloaded?: boolean;
          }>;
        };
      };
    };
  }>('suwayomi', {
    method: 'POST',
    path: '/api/graphql',
    body: {
      query:
        'query GetMangaChapters($mangaId: Int!) { manga(id: $mangaId) { chapters { nodes { id name chapterNumber isDownloaded } } } }',
      variables: { mangaId: numericMangaId },
    },
  });
  return cachedResp?.ok && Array.isArray(cachedResp.data?.data?.manga?.chapters?.nodes)
    ? cachedResp.data.data.manga.chapters.nodes
    : [];
}

export async function fetchSuwayomiChaptersForManga(
  mangaId?: string,
  titleFallback?: string
): Promise<{ ok: boolean; mangaId?: string; chapters: SuwayomiChapterInfo[] }> {
  const gqlProbe = await companionProxy<{
    data?: { sources?: { nodes?: Array<{ id: string }> } };
  }>('suwayomi', {
    method: 'POST',
    path: '/api/graphql',
    body: { query: 'query { sources { nodes { id } } }' },
  });
  const useGraphql = Boolean(gqlProbe?.ok && Array.isArray(gqlProbe.data?.data?.sources?.nodes));

  let resolvedId = mangaId;
  if (!resolvedId && titleFallback) {
    resolvedId = await resolveSuwayomiMangaMatch(titleFallback, useGraphql);
  }
  if (!resolvedId) {
    return { ok: false, chapters: [] };
  }

  const numericMangaId = Number(resolvedId);
  if (useGraphql && Number.isFinite(numericMangaId)) {
    const raw = await fetchSuwayomiGraphqlChapters(numericMangaId);
    const sorted = [...raw].sort(
      (a, b) => (a.chapterNumber ?? 0) - (b.chapterNumber ?? 0) || a.id - b.id
    );
    return {
      ok: true,
      mangaId: resolvedId,
      chapters: sorted.map((c, idx) => ({
        id: c.id,
        title: c.name?.trim() || `Chapter ${c.chapterNumber ?? idx + 1}`,
        chapterNumber: c.chapterNumber,
        downloaded: Boolean(c.isDownloaded),
      })),
    };
  }

  const restResp = await companionProxy<
    Array<{ id: number; name?: string; chapterNumber?: number; downloaded?: boolean }>
  >('suwayomi', {
    method: 'GET',
    path: `/api/v1/manga/${encodeURIComponent(resolvedId)}/chapters`,
    params: { onlineFetch: true },
  });
  const rawRest = restResp?.ok && Array.isArray(restResp.data) ? restResp.data : [];
  const sortedRest = [...rawRest].sort(
    (a, b) => (a.chapterNumber ?? 0) - (b.chapterNumber ?? 0) || a.id - b.id
  );
  return {
    ok: Boolean(restResp?.ok),
    mangaId: resolvedId,
    chapters: sortedRest.map((c, idx) => ({
      id: c.id,
      title: c.name?.trim() || `Chapter ${c.chapterNumber ?? idx + 1}`,
      chapterNumber: c.chapterNumber,
      downloaded: Boolean(c.downloaded),
    })),
  };
}

async function triggerSuwayomiMangaDownload(
  item: DiscoverItem,
  release: SourceReleaseOption | undefined,
  selectedChapterIds?: number[],
  selectedChapterNumbers?: number[]
): Promise<{ ok: boolean; detail: string; queuedCount?: number; totalChapters?: number; mangaId?: string }> {
  let mangaId = release?.sourceId === 'suwayomi-server' ? release.foreignBookId : undefined;
  let useGraphql = false;

  // Probe whether Suwayomi GraphQL is available
  const gqlProbe = await companionProxy<{
    data?: { sources?: { nodes?: Array<{ id: string; name?: string; lang?: string }> } };
    errors?: Array<{ message?: string }>;
  }>('suwayomi', {
    method: 'POST',
    path: '/api/graphql',
    body: {
      query: 'query { sources { nodes { id name lang } } }',
    },
  });
  if (gqlProbe?.ok && Array.isArray(gqlProbe.data?.data?.sources?.nodes)) {
    useGraphql = true;
  }

  if (!mangaId) {
    mangaId = await resolveSuwayomiMangaMatch(item.title, useGraphql);
  }

  if (!mangaId) {
    if (gqlProbe && !gqlProbe.ok && gqlProbe.status_code !== 404) {
      return { ok: false, detail: describeProxyFailure('Suwayomi', gqlProbe) };
    }
    return { ok: false, detail: `No Suwayomi source matched "${item.title}".` };
  }

  const numericMangaId = Number(mangaId);
  const selectedSet =
    selectedChapterIds && selectedChapterIds.length > 0 ? new Set(selectedChapterIds) : null;
  const selectedNumSet =
    !selectedSet && selectedChapterNumbers && selectedChapterNumbers.length > 0
      ? new Set(selectedChapterNumbers)
      : null;

  if (useGraphql && Number.isFinite(numericMangaId)) {
    // 1. Add manga to Suwayomi library
    await companionProxy('suwayomi', {
      method: 'POST',
      path: '/api/graphql',
      body: {
        query:
          'mutation UpdateManga($id: Int!) { updateManga(input: { id: $id, patch: { inLibrary: true } }) { manga { id inLibrary } } }',
        variables: { id: numericMangaId },
      },
    });

    // 2. Fetch chapter list online (with cached DB fallback)
    const chapters = await fetchSuwayomiGraphqlChapters(numericMangaId);
    const toDownload = selectedSet
      ? chapters.filter((c) => selectedSet.has(c.id)).map((c) => c.id)
      : selectedNumSet
        ? chapters
            .filter((c) => c.chapterNumber !== undefined && selectedNumSet.has(c.chapterNumber))
            .map((c) => c.id)
        : chapters.filter((c) => !c.isDownloaded).map((c) => c.id);

    const effectiveIds =
      toDownload.length > 0
        ? toDownload
        : selectedChapterIds && selectedChapterIds.length > 0
          ? selectedChapterIds
          : selectedNumSet
            ? chapters.filter((c) => !c.isDownloaded).slice(0, selectedNumSet.size).map((c) => c.id)
            : [];

    if (effectiveIds.length === 0) {
      if (chapters.length === 0) {
        return {
          ok: false,
          mangaId,
          detail: `Suwayomi matched "${item.title}" but found 0 chapters on that extension.`,
        };
      }
      return {
        ok: true,
        mangaId,
        queuedCount: 0,
        totalChapters: chapters.length,
        detail: 'Added to Suwayomi library (all chapters already downloaded)',
      };
    }

    // 3. Enqueue downloads via GraphQL
    const dlResp = await companionProxy<{
      data?: { enqueueChapterDownloads?: { downloadStatus?: { state?: string } } };
      errors?: Array<{ message?: string }>;
    }>('suwayomi', {
      method: 'POST',
      path: '/api/graphql',
      body: {
        query:
          'mutation EnqueueDownloads($ids: [Int!]!) { enqueueChapterDownloads(input: { ids: $ids }) { downloadStatus { state } } }',
        variables: { ids: effectiveIds },
      },
    });
    const gqlErr = extractGraphqlError(dlResp?.data);
    if (dlResp?.ok && !gqlErr) {
      if (dlResp.data?.data?.enqueueChapterDownloads?.downloadStatus?.state === 'STOPPED') {
        await companionProxy('suwayomi', {
          method: 'POST',
          path: '/api/graphql',
          body: {
            query: 'mutation { startDownloader(input: {}) { downloadStatus { state } } }',
          },
        }).catch(() => {});
      }
      return {
        ok: true,
        mangaId,
        queuedCount: effectiveIds.length,
        totalChapters: chapters.length,
        detail: `Queued ${effectiveIds.length} ${effectiveIds.length === 1 ? 'chapter' : 'chapters'} in Suwayomi`,
      };
    }
    return {
      ok: false,
      detail: gqlErr
        ? `Suwayomi GraphQL error: ${gqlErr}`
        : describeProxyFailure('Suwayomi', dlResp),
    };
  }

  // Legacy REST (/api/v1) fallback for older Suwayomi-Server versions
  await companionProxy('suwayomi', {
    method: 'GET',
    path: `/api/v1/manga/${encodeURIComponent(mangaId)}/library`,
  });

  const chaptersResp = await companionProxy<
    Array<{ id: number; chapterNumber?: number; downloaded?: boolean }>
  >('suwayomi', {
    method: 'GET',
    path: `/api/v1/manga/${encodeURIComponent(mangaId)}/chapters`,
    params: { onlineFetch: true },
  });
  const chapters = chaptersResp?.ok && Array.isArray(chaptersResp.data) ? chaptersResp.data : [];
  const toDownload = selectedSet
    ? chapters.filter((c) => selectedSet.has(c.id)).map((c) => c.id)
    : selectedNumSet
      ? chapters
          .filter((c) => c.chapterNumber !== undefined && selectedNumSet.has(c.chapterNumber))
          .map((c) => c.id)
      : chapters.filter((c) => !c.downloaded).map((c) => c.id);
  const effectiveIds =
    toDownload.length > 0
      ? toDownload
      : selectedChapterIds && selectedChapterIds.length > 0
        ? selectedChapterIds
        : selectedNumSet
          ? chapters.filter((c) => !c.downloaded).slice(0, selectedNumSet.size).map((c) => c.id)
          : [];

  if (effectiveIds.length === 0) {
    if (chapters.length === 0) {
      return {
        ok: false,
        mangaId,
        detail: `Suwayomi matched "${item.title}" but found 0 chapters on that extension.`,
      };
    }
    return {
      ok: true,
      mangaId,
      queuedCount: 0,
      totalChapters: chapters.length,
      detail: 'Added to Suwayomi library (all chapters already downloaded)',
    };
  }

  const dlResp = await companionProxy('suwayomi', {
    method: 'POST',
    path: '/api/v1/download/batch',
    body: { chapterIds: effectiveIds },
  });
  if (dlResp?.ok) {
    return {
      ok: true,
      mangaId,
      queuedCount: effectiveIds.length,
      totalChapters: chapters.length,
      detail: `Queued ${effectiveIds.length} ${effectiveIds.length === 1 ? 'chapter' : 'chapters'} in Suwayomi`,
    };
  }
  return { ok: false, detail: describeProxyFailure('Suwayomi', dlResp) };
}

export interface ServerDownloadOptions {
  selectedChapterIds?: (string | number)[];
  selectedChapterNumbers?: number[];
  selectedItems?: Array<{ item: DiscoverItem; release?: SourceReleaseOption }>;
}

export async function executeServerDownload(
  item: DiscoverItem,
  release: SourceReleaseOption | undefined,
  options?: ServerDownloadOptions
): Promise<{
  ok: boolean;
  detail: string;
  serviceName?: string;
  statusLabel?: string;
  queuedCount?: number;
  totalChapters?: number;
  mangaId?: string;
}> {
  const isTopLevelManga =
    item.kind === 'manga' ||
    (item.kind === 'series' && (item.format === 'CBZ' || item.format === 'CBR'));
  const suwayomiReadyTop = isServerServiceReady('suwayomi');
  const routeBatchToSuwayomi =
    release?.sourceId === 'suwayomi-server' || (isTopLevelManga && suwayomiReadyTop);

  // Batch multi-item dispatch (e.g. selected volumes/books in Shelfmark, Readarr, or qBittorrent).
  // Skip for Suwayomi manga batches so we resolve the series ONCE and enqueue all selected chapters together.
  if (!routeBatchToSuwayomi && options?.selectedItems && options.selectedItems.length > 1) {
    let successCount = 0;
    let lastServiceName: string | undefined;
    let lastStatusLabel: string | undefined;
    let lastError = '';
    for (const entry of options.selectedItems) {
      const res = await executeServerDownload(entry.item, entry.release ?? release);
      if (res.ok) {
        successCount += 1;
        lastServiceName = res.serviceName ?? lastServiceName;
        lastStatusLabel = res.statusLabel ?? lastStatusLabel;
      } else {
        lastError = res.detail;
      }
    }
    if (successCount > 0) {
      return {
        ok: true,
        serviceName: lastServiceName,
        statusLabel: lastStatusLabel || 'Queued on Server',
        queuedCount: successCount,
        detail: `Sent ${successCount} of ${options.selectedItems.length} selected items to ${lastServiceName || 'Server'}`,
      };
    }
    return { ok: false, detail: lastError || 'Server grab failed for selected items.' };
  }

  const singleItem = !routeBatchToSuwayomi ? (options?.selectedItems?.[0]?.item ?? item) : item;
  const singleRelease = !routeBatchToSuwayomi ? (options?.selectedItems?.[0]?.release ?? release) : release;
  const guidMagnet =
    singleRelease?.guid && singleRelease.guid.startsWith('magnet:')
      ? singleRelease.guid
      : undefined;
  const magnetOrUrl =
    singleRelease?.magnetUrl ||
    guidMagnet ||
    singleRelease?.downloadUrl ||
    singleItem.downloadUrl;
  const isAudio = singleItem.kind === 'audiobook';
  const isManga =
    singleItem.kind === 'manga' ||
    (singleItem.kind === 'series' && (singleItem.format === 'CBZ' || singleItem.format === 'CBR'));
  const qbitCategory = isAudio ? 'audiobooks' : isManga ? 'manga' : 'books';

  // 1. If we have a magnet or torrent URL (e.g. from Prowlarr), send to qBittorrent (with Prowlarr native grab fallback)
  const isProwlarrRelease = Boolean(singleRelease?.sourceId.startsWith('prowlarr-'));
  if (magnetOrUrl && (magnetOrUrl.startsWith('magnet:') || isProwlarrRelease)) {
    const qbitReady = isServerServiceReady('qbittorrent');
    let qbFailureMsg: string | null = null;

    if (qbitReady) {
      const qbRes = await companionProxy('qbittorrent', {
        method: 'POST',
        path: '/api/v2/torrents/add',
        body: { urls: magnetOrUrl, category: qbitCategory },
        contentType: 'application/x-www-form-urlencoded',
      });
      const qbBodyStr = typeof qbRes?.data === 'string' ? qbRes.data.trim() : '';
      const qbRejected = qbBodyStr === 'Fails.' || /^fail/i.test(qbBodyStr);
      if (qbRes?.ok && !qbRejected) {
        return {
          ok: true,
          serviceName: 'qBittorrent',
          statusLabel: 'Queued on Server',
          queuedCount: 1,
          detail: `Queued in qBittorrent (${qbitCategory})`,
        };
      }
      qbFailureMsg = qbRejected
        ? describeProxyFailure('qBittorrent', {
            ok: false,
            status_code: qbRes?.status_code ?? 200,
            target_url: qbRes?.target_url,
            error: 'qBittorrent rejected torrent URL ("Fails.")',
          })
        : describeProxyFailure('qBittorrent', qbRes);
    }

    // Fallback for Prowlarr HTTP/private-tracker releases (or when qBittorrent is wired inside Prowlarr):
    // ask Prowlarr itself to grab { guid, indexerId } and push the .torrent directly to its download client.
    if (
      isProwlarrRelease &&
      singleRelease?.guid &&
      typeof singleRelease.indexerId === 'number' &&
      isServerServiceReady('prowlarr')
    ) {
      const grabRes = await companionProxy('prowlarr', {
        method: 'POST',
        path: '/api/v1/search',
        body: {
          guid: singleRelease.guid,
          indexerId: singleRelease.indexerId,
        },
      });
      if (grabRes?.ok) {
        return {
          ok: true,
          serviceName: 'Prowlarr → qBittorrent',
          statusLabel: 'Queued on Server',
          queuedCount: 1,
          detail: `Grabbed via Prowlarr (${singleRelease.sourceName || 'Indexer'}) → Download Client`,
        };
      }
      return {
        ok: false,
        detail: qbFailureMsg
          ? `${qbFailureMsg} · Prowlarr grab fallback: ${describeProxyFailure('Prowlarr', grabRes)}`
          : describeProxyFailure('Prowlarr', grabRes),
      };
    }

    if (isProwlarrRelease || magnetOrUrl.startsWith('magnet:')) {
      return {
        ok: false,
        detail:
          qbFailureMsg ||
          'qBittorrent is not configured in Server Settings (enter its Tailscale Serve URL or link pos-agent).',
      };
    }
  }

  // 2. Shelfmark download (preferred over Readarr for books/audiobooks whenever configured)
  const explicitReadarr = singleRelease?.sourceId === 'readarr-server' || Boolean(singleRelease?.readarrBookId);
  const explicitShelfmark =
    singleRelease?.sourceId === 'shelfmark-server' ||
    Boolean(singleRelease?.shelfmarkId) ||
    Boolean(singleRelease?.shelfmarkSourceId);
  const shelfmarkReady = isServerServiceReady('shelfmark');
  if (explicitShelfmark || (!explicitReadarr && !isManga && shelfmarkReady)) {
    if (!shelfmarkReady) {
      return { ok: false, detail: 'Shelfmark is not configured in Server Settings.' };
    }
    const shelfmarkId =
      singleRelease?.shelfmarkId ||
      (explicitShelfmark ? singleRelease?.foreignBookId || singleItem.id.replace(/^shelfmark-/, '') : '');
    const smResult = await queueShelfmarkDownload(companionProxy, {
      title: singleItem.title,
      author: singleItem.author,
      isAudio,
      shelfmarkId: shelfmarkId || undefined,
      shelfmarkSource: singleRelease?.shelfmarkSource,
      shelfmarkSourceId: singleRelease?.shelfmarkSourceId,
      shelfmarkProvider: singleRelease?.shelfmarkProvider,
      shelfmarkPayload: singleRelease?.shelfmarkPayload,
    });
    if (smResult.ok) {
      return {
        ok: true,
        serviceName: 'Shelfmark',
        statusLabel: 'Sent to Shelfmark',
        queuedCount: 1,
        detail: smResult.detail,
      };
    }
    if (explicitShelfmark || !isServerServiceReady('readarr')) {
      return { ok: false, detail: smResult.detail };
    }
  }

  // 3. For manga (or explicit Suwayomi source), trigger Suwayomi only when configured
  const suwayomiReady = isServerServiceReady('suwayomi');
  if (singleRelease?.sourceId === 'suwayomi-server' || (isManga && suwayomiReady)) {
    if (!suwayomiReady) {
      return { ok: false, detail: 'Suwayomi is not configured in Server Settings.' };
    }
    const numericChapterIds = (options?.selectedChapterIds ?? [])
      .map((id) => Number(id))
      .filter((n) => Number.isFinite(n) && n > 0);
    const numericChapterNums = (options?.selectedChapterNumbers ?? []).filter(
      (n) => Number.isFinite(n) && n > 0
    );
    const suwayomiResult = await triggerSuwayomiMangaDownload(
      singleItem,
      singleRelease,
      numericChapterIds.length > 0 ? numericChapterIds : undefined,
      numericChapterNums.length > 0 ? numericChapterNums : undefined
    );
    if (suwayomiResult.ok) {
      return {
        ...suwayomiResult,
        serviceName: 'Suwayomi',
        statusLabel: 'Sent to Suwayomi',
      };
    }
    if (singleRelease?.sourceId === 'suwayomi-server' || isManga) {
      return suwayomiResult;
    }
  }

  // 4. Optional Readarr fallback — strictly skipped if Readarr is Not Configured
  const readarrReady = isServerServiceReady('readarr');
  if (!readarrReady) {
    return {
      ok: false,
      detail: shelfmarkReady
        ? 'No matching Shelfmark release found and Readarr is not configured.'
        : 'No server download backend is configured for this title.',
    };
  }
  const foreignBookId = singleRelease?.foreignBookId || singleItem.foreignBookId;
  const lookup = await companionProxy<Array<Record<string, unknown>>>('readarr', {
    method: 'GET',
    path: '/api/v1/book/lookup',
    params: { term: singleItem.title },
  });
  if (!lookup?.ok) {
    return { ok: false, detail: describeProxyFailure('Readarr', lookup) };
  }
  const match = Array.isArray(lookup.data)
    ? (foreignBookId ? lookup.data.find((b) => b.foreignBookId === foreignBookId) : undefined) ?? lookup.data[0]
    : null;

  if (match) {
    const existingId = typeof match.id === 'number' && match.id > 0 ? match.id : 0;
    if (existingId > 0) {
      const cmdRes = await companionProxy('readarr', {
        method: 'POST',
        path: '/api/v1/command',
        body: { name: 'BookSearch', bookIds: [existingId] },
      });
      if (cmdRes?.ok) {
        return {
          ok: true,
          serviceName: 'Readarr',
          statusLabel: 'Sent to Readarr',
          detail: 'Sent to Readarr · Searching for release on server',
        };
      }
      return { ok: false, detail: describeProxyFailure('Readarr', cmdRes) };
    }

    const [rootsRes, qualityRes, metaRes] = await Promise.all([
      companionProxy<Array<{ path?: string }>>('readarr', { method: 'GET', path: '/api/v1/rootfolder' }),
      companionProxy<Array<{ id?: number }>>('readarr', { method: 'GET', path: '/api/v1/qualityprofile' }),
      companionProxy<Array<{ id?: number }>>('readarr', { method: 'GET', path: '/api/v1/metadataprofile' }),
    ]);
    const rootFolderPath = rootsRes?.data?.[0]?.path;
    const qualityProfileId = qualityRes?.data?.[0]?.id;
    const metadataProfileId = metaRes?.data?.[0]?.id;
    const rawAuthor = (match.author && typeof match.author === 'object'
      ? (match.author as Record<string, unknown>)
      : {}) as Record<string, unknown>;

    const added = await companionProxy<{ id?: number }>('readarr', {
      method: 'POST',
      path: '/api/v1/book',
      body: {
        ...match,
        monitored: true,
        addOptions: { searchForNewBook: true },
        author: {
          ...rawAuthor,
          monitored: true,
          ...(rootFolderPath && !rawAuthor.rootFolderPath ? { rootFolderPath } : {}),
          ...(qualityProfileId && !rawAuthor.qualityProfileId ? { qualityProfileId } : {}),
          ...(metadataProfileId && !rawAuthor.metadataProfileId ? { metadataProfileId } : {}),
        },
      },
    });
    if (added?.ok) {
      return {
        ok: true,
        serviceName: 'Readarr',
        statusLabel: 'Sent to Readarr',
        detail: 'Sent to Readarr · Queued on Server',
      };
    }
    return { ok: false, detail: describeProxyFailure('Readarr', added) };
  }

  return { ok: false, detail: `No Readarr match found for "${singleItem.title}".` };
}

export interface StorageService {
  getSnapshot(isServerConnected?: boolean): Promise<StorageSnapshot>;
  buildBackupPayload(books: LibraryBook[]): string;
}

export const storageService: StorageService = {
  async getSnapshot(isServerConnected = false) {
    let localCapacityGb = 128;
    try {
      if (navigator.storage && typeof navigator.storage.estimate === 'function') {
        const est = await navigator.storage.estimate();
        if (est.quota && est.quota > 0) {
          localCapacityGb = Math.max(1, Math.round(est.quota / (1024 ** 3)));
        }
      }
    } catch {
      // keep default
    }

    const vaultBreakdown = await getVaultStorageBreakdown();
    const toGb = (bytes: number) => +(bytes / (1024 ** 3)).toFixed(4);

    const base: StorageSnapshot = {
      localCapacityGb,
      localBaselineEpubGb: toGb(vaultBreakdown.epubBytes),
      localBaselineMangaGb: toGb(vaultBreakdown.mangaBytes),
      localBaselineAudioGb: toGb(vaultBreakdown.audioBytes),
      localMountLabel: 'On-Device App Vault (IndexedDB)',
      serverMountPath: '/mnt/media',
      serverUsedTb: 0,
      serverTotalTb: 0,
    };

    if (!isServerConnected) {
      return base;
    }

    const session = await getSession();
    if (!session) return base;

    const mediaStorage = await fetchCompanionMediaStorage();
    const summary = summarizeMediaStorage(mediaStorage);
    return {
      ...base,
      serverMountPath: summary.mountPath,
      serverUsedTb: summary.usedTb,
      serverTotalTb: summary.totalTb,
    };
  },

  buildBackupPayload(books) {
    const localBooks = books.filter((b) => b.cachedLocally);
    return JSON.stringify(
      {
        app: 'Nocturne',
        exportedAt: new Date().toISOString(),
        localCount: localBooks.length,
        titles: localBooks.map((b) => ({
          id: b.id,
          title: b.title,
          author: b.author,
          format: b.format,
          progress: b.progress,
          sizeLabel: b.sizeLabel,
        })),
      },
      null,
      2
    );
  },
};
