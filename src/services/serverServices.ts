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
export const DOWNLOADER_SERVICE_IDS: SelfHostedServiceId[] = [
  'shelfmark',
  'suwayomi',
  'prowlarr',
  'qbittorrent',
  'readarr',
];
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
    urlPlaceholder: 'https://nighthawk.tailnet.ts.net:5000',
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
    urlPlaceholder: 'https://nighthawk.tailnet.ts.net:13378',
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
    urlPlaceholder: 'https://nighthawk.tailnet.ts.net:8084',
    authLabel: 'API Key or user:pass (optional)',
    authPlaceholder: 'SHELFMARK_API_KEY or user:pass',
    authRequired: false,
  },
  suwayomi: {
    id: 'suwayomi',
    name: 'Suwayomi',
    category: 'downloader',
    mediaLabel: 'Manga',
    description: 'Offloads manga chapter downloads to your server from Discover.',
    urlPlaceholder: 'https://nighthawk.tailnet.ts.net:4567',
    authLabel: 'Auth Token or user:pass (optional)',
    authPlaceholder: 'Optional Bearer token or user:pass',
    authRequired: false,
  },
  prowlarr: {
    id: 'prowlarr',
    name: 'Prowlarr',
    category: 'downloader',
    mediaLabel: 'Torznab & Usenet Indexers',
    description: 'Searches your private & public Torznab/Newznab indexers in Discover.',
    urlPlaceholder: 'https://nighthawk.tailnet.ts.net:9696',
    authLabel: 'API Key',
    authPlaceholder: 'Prowlarr API key (Settings → General)',
    authRequired: true,
  },
  qbittorrent: {
    id: 'qbittorrent',
    name: 'qBittorrent',
    category: 'downloader',
    mediaLabel: 'VPN Torrent Queue',
    description: 'Handles torrent/magnet grabs from Prowlarr and live Server Queue transfers.',
    urlPlaceholder: 'https://nighthawk.tailnet.ts.net:8080',
    authLabel: 'WebUI Credentials (user:pass)',
    authPlaceholder: 'admin:yourpassword',
    authRequired: false,
  },
  readarr: {
    id: 'readarr',
    name: 'Readarr',
    category: 'downloader',
    mediaLabel: 'Books & Audiobooks · Optional',
    description: 'Optional fallback downloader used automatically when Shelfmark is not configured.',
    urlPlaceholder: 'https://nighthawk.tailnet.ts.net:8787',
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
      prowlarr: createDefaultServiceConfig('prowlarr'),
      qbittorrent: createDefaultServiceConfig('qbittorrent'),
      readarr: createDefaultServiceConfig('readarr'),
    },
    preferServerDownloaders: false,
    preferServerDownloadersUserOverride: false,
  };
}

/**
 * Normalizes a self-hosted service base URL:
 * - Defaults `.ts.net` and non-local domain names to `https://` (Tailscale Serve / reverse proxy safe),
 *   while keeping `localhost`, `127.0.0.1`, `[::1]`, `.local`, and raw IPv4 literals on `http://` when omitted.
 * - Strips accidental browser `#...` hash fragments, `?query` strings, and trailing `/api(/v1|/v2|/graphql)`
 *   or `/webui` suffixes while preserving Tailscale Serve subpaths (e.g. `https://nighthawk.ts.net/shelfmark`).
 */
export function normalizeServiceBaseUrl(raw: string): string {
  let trimmed = raw.trim();
  if (!trimmed) return '';

  // Strip hash fragments or query parameters pasted from a browser WebUI URL (e.g. /#/login)
  const hashIdx = trimmed.indexOf('#');
  if (hashIdx !== -1) trimmed = trimmed.slice(0, hashIdx);
  const queryIdx = trimmed.indexOf('?');
  if (queryIdx !== -1) trimmed = trimmed.slice(0, queryIdx);
  trimmed = trimmed.trim();
  if (!trimmed) return '';

  let withProto: string;
  if (/^https?:\/\//i.test(trimmed)) {
    withProto = trimmed;
  } else {
    const isLocalOrIp =
      /^(localhost|127\.0\.0\.1|\[::1\]|\d{1,3}(?:\.\d{1,3}){3})(:\d+)?(\/|$)/i.test(trimmed) ||
      /^[^/]+\.local(:\d+)?(\/|$)/i.test(trimmed);
    withProto = `${isLocalOrIp ? 'http' : 'https'}://${trimmed}`;
  }

  let cleaned = withProto.replace(/\/+$/, '');
  // Strip accidental API/WebUI endpoint tails without touching valid Tailscale Serve subpaths
  cleaned = cleaned.replace(/\/(?:api(?:\/v\d+|\/graphql)?|webui)$/i, '');
  return cleaned.replace(/\/+$/, '');
}

const SENSITIVE_QUERY_PARAM_RE =
  /^(api[_-]?key|token|stream_token|access_token|auth|password|pass|passkey|secret|key|arl)$/i;

/**
 * Redacts credentials and sensitive query parameters from a URL so it is always safe
 * to log to the console and surface in UI error messages.
 */
export function sanitizeDiagnosticUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) {
      parsed.username = '';
      parsed.password = '';
    }
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_PARAM_RE.test(key)) {
        parsed.searchParams.set(key, '[REDACTED]');
      }
    }
    // Redact Kavita /opds/<token> path segments if present
    parsed.pathname = parsed.pathname.replace(/(\/opds\/)[^/]+/gi, '$1[REDACTED]');
    return parsed.toString();
  } catch {
    return trimmed
      .replace(/(\/\/)[^/@]+@/g, '$1')
      .replace(
        /([?&](?:api[_-]?key|token|stream_token|access_token|password|passkey|secret|key)=)[^&#\s]+/gi,
        '$1[REDACTED]'
      );
  }
}

/**
 * Redacts explicit secret values and common credential patterns from error strings / response snippets.
 */
export function redactSecretsFromText(text: string, secrets: Array<string | undefined> = []): string {
  if (!text) return '';
  let out = text;
  for (const rawSecret of secrets) {
    const s = rawSecret?.trim();
    if (!s || s.length < 4) continue;
    out = out.split(s).join('[REDACTED]');
    if (s.includes(':')) {
      const [, pass] = s.split(':', 2);
      if (pass && pass.trim().length >= 4) {
        out = out.split(pass.trim()).join('[REDACTED]');
      }
    }
  }
  out = out
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(/(Basic\s+)[A-Za-z0-9+/=]+/gi, '$1[REDACTED]')
    .replace(/(\bSID=)[^;\s"']+/gi, '$1[REDACTED]')
    .replace(
      /([?&](?:api[_-]?key|token|stream_token|access_token|password|passkey|secret|key)=)[^&#\s"']+/gi,
      '$1[REDACTED]'
    );
  return out;
}

export function isHtmlResponsePayload(data: unknown, contentType = ''): boolean {
  if (contentType.toLowerCase().includes('text/html')) return true;
  if (typeof data !== 'string') return false;
  const head = data.trimStart().slice(0, 120).toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html');
}

export function extractUpstreamErrorDetail(
  data: unknown,
  fallback?: string,
  secrets: Array<string | undefined> = []
): string | undefined {
  if (data !== null && data !== undefined) {
    if (typeof data === 'string') {
      const trimmed = data.trim();
      if (trimmed) {
        if (isHtmlResponsePayload(trimmed)) {
          return 'Received HTML page instead of JSON API response (check Tailscale Serve subpath/port or WebUI login redirect)';
        }
        const snippet = trimmed.length > 180 ? `${trimmed.slice(0, 180)}…` : trimmed;
        return redactSecretsFromText(snippet, secrets);
      }
    } else if (Array.isArray(data) && data.length > 0) {
      // Arr / Prowlarr validation error arrays: [{ errorMessage: "..." }]
      const first = data[0] as Record<string, unknown> | undefined;
      const msg = first && (first.errorMessage ?? first.message ?? first.error);
      if (typeof msg === 'string' && msg.trim()) {
        return redactSecretsFromText(msg.trim(), secrets);
      }
    } else if (typeof data === 'object') {
      const obj = data as Record<string, unknown>;
      // GraphQL errors array
      if (Array.isArray(obj.errors) && obj.errors.length > 0) {
        const firstErr = obj.errors[0] as Record<string, unknown> | undefined;
        if (typeof firstErr?.message === 'string' && firstErr.message.trim()) {
          return redactSecretsFromText(firstErr.message.trim(), secrets);
        }
      }
      for (const key of ['error', 'detail', 'message', 'reason', 'title']) {
        const val = obj[key];
        if (typeof val === 'string' && val.trim()) {
          return redactSecretsFromText(val.trim(), secrets);
        }
      }
    }
  }
  return fallback ? redactSecretsFromText(fallback, secrets) : undefined;
}

export function extractThrownErrorMessage(
  err: unknown,
  fallback = 'Connection failed',
  secrets: Array<string | undefined> = []
): string {
  let raw = '';
  if (typeof err === 'string' && err.trim()) {
    // Tauri Rust plugin-http / invoke() rejects with plain string messages
    raw = err.trim();
  } else if (err instanceof Error && err.message.trim()) {
    raw = err.message.trim();
  } else if (err && typeof err === 'object' && 'message' in err) {
    const m = (err as { message?: unknown }).message;
    if (typeof m === 'string' && m.trim()) raw = m.trim();
  }
  if (!raw) return fallback;
  return redactSecretsFromText(raw, secrets);
}

export interface ServiceDiagnosticError {
  service: string;
  mode: 'direct' | 'pos-agent';
  method: string;
  targetUrl: string;
  statusCode: number;
  error: string;
  timestamp: number;
}

const latestDiagnosticErrors = new Map<string, ServiceDiagnosticError>();

export function getLatestServiceDiagnosticError(serviceId: string): ServiceDiagnosticError | null {
  return latestDiagnosticErrors.get(serviceId.toLowerCase()) ?? null;
}

export function clearServiceDiagnosticError(serviceId?: string): void {
  if (serviceId) {
    latestDiagnosticErrors.delete(serviceId.toLowerCase());
  } else {
    latestDiagnosticErrors.clear();
  }
}

export function formatServiceFailureMessage(entry: {
  serviceName: string;
  statusCode: number;
  targetUrl?: string;
  error?: string;
}): string {
  const safeUrl = entry.targetUrl ? sanitizeDiagnosticUrl(entry.targetUrl) : '';
  const statusLabel = entry.statusCode > 0 ? `HTTP ${entry.statusCode}` : 'Network/TLS Error';
  const urlPart = safeUrl ? ` [${safeUrl}]` : '';
  const detailPart =
    entry.error && entry.error !== statusLabel ? `: ${entry.error}` : '';
  return `${entry.serviceName} (${statusLabel})${urlPart}${detailPart}`;
}

export function logDownloadServiceFailure(input: {
  service: string;
  mode: 'direct' | 'pos-agent';
  method?: string;
  targetUrl: string;
  statusCode: number;
  error: string;
  secrets?: Array<string | undefined>;
}): ServiceDiagnosticError {
  const safeUrl = sanitizeDiagnosticUrl(input.targetUrl);
  const safeError = redactSecretsFromText(input.error || 'Request failed', input.secrets ?? []);
  const record: ServiceDiagnosticError = {
    service: input.service.toLowerCase(),
    mode: input.mode,
    method: (input.method || 'GET').toUpperCase(),
    targetUrl: safeUrl,
    statusCode: input.statusCode,
    error: safeError,
    timestamp: Date.now(),
  };
  latestDiagnosticErrors.set(record.service, record);

  const statusText = record.statusCode > 0 ? `HTTP ${record.statusCode}` : 'NETWORK_ERROR';
  console.warn(
    `[Nocturne][DownloadService] ${record.service} (${record.mode}) ${record.method} ${safeUrl} -> ${statusText}: ${safeError}`
  );
  return record;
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
        const entry = (parsed.services as Record<string, Partial<ServerServiceConfig> | undefined>)[id];
        if (entry && typeof entry === 'object') {
          const rawUrl = typeof entry.url === 'string' ? entry.url : '';
          const url = rawUrl.trim() ? normalizeServiceBaseUrl(rawUrl) : '';
          const enabled = Boolean(entry.enabled);
          const viaHomeServer = Boolean(entry.viaHomeServer);
          const status: ServerServiceStatus =
            (!enabled || !url.trim()) && !viaHomeServer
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
            lastStatusCode:
              typeof entry.lastStatusCode === 'number' ? entry.lastStatusCode : undefined,
            lastTargetUrl:
              typeof entry.lastTargetUrl === 'string' ? entry.lastTargetUrl : undefined,
            lastTestedAt: typeof entry.lastTestedAt === 'number' ? entry.lastTestedAt : undefined,
            viaHomeServer,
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
 * via an enabled URL or through a connected Power of Simple Home Server).
 * Never locks out an enabled direct URL or running Home Server service due to a
 * stale `status === 'unreachable'` probe badge so Discover can recover automatically
 * and surface live request diagnostics.
 */
export function isSelfHostedServiceConfigured(
  id: SelfHostedServiceId,
  state: ServerServicesState = loadServerServicesState(),
  homeServerConfiguredIds?: Set<string> | null
): boolean {
  const svc = state.services[id];
  if (!svc) return false;
  if (svc.enabled && Boolean(svc.url.trim())) {
    return true;
  }
  const eff = getEffectiveServiceStatus(svc, homeServerConfiguredIds);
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
 * is connected, unless the user explicitly toggled it off.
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
 * - Uses Prowlarr/qBittorrent separately via indexer resolution.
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

function encodeBasicAuth(userPass: string): string {
  try {
    const bytes = new TextEncoder().encode(userPass);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return `Basic ${btoa(binary)}`;
  } catch {
    return `Basic ${btoa(userPass)}`;
  }
}

function isUserPassCredential(token: string): boolean {
  return (
    token.includes(':') &&
    !/^(bearer|basic)\s+/i.test(token) &&
    !/^https?:\/\//i.test(token)
  );
}

function splitUserPass(token: string, defaultUser = 'admin'): { username: string; password: string } | null {
  const trimmed = token.trim();
  if (!trimmed) return null;
  const idx = trimmed.indexOf(':');
  if (idx === -1) {
    return { username: defaultUser, password: trimmed };
  }
  const username = trimmed.slice(0, idx).trim() || defaultUser;
  const password = trimmed.slice(idx + 1);
  if (!password) return null;
  return { username, password };
}

export function buildDirectServiceHeaders(
  id: SelfHostedServiceId,
  apiKey: string,
  baseUrl?: string
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json, */*',
  };

  if (id === 'qbittorrent' && baseUrl) {
    try {
      const origin = new URL(baseUrl).origin;
      headers.Origin = origin;
      headers.Referer = `${baseUrl.replace(/\/+$/, '')}/`;
    } catch {
      headers.Referer = `${baseUrl.replace(/\/+$/, '')}/`;
    }
  }

  const token = apiKey.trim();
  if (!token) return headers;

  switch (id) {
    case 'audiobookshelf':
      headers.Authorization = /^bearer\s+/i.test(token) ? token : `Bearer ${token}`;
      break;
    case 'kavita': {
      const cleanKey = token.includes('/opds/')
        ? token.split('/opds/').pop()?.replace(/\/+$/, '') || token
        : token;
      headers['x-api-key'] = cleanKey;
      headers.Authorization = /^bearer\s+/i.test(cleanKey) ? cleanKey : `Bearer ${cleanKey}`;
      break;
    }
    case 'readarr':
    case 'prowlarr':
      if (/^bearer\s+/i.test(token)) {
        headers.Authorization = token;
      } else {
        headers['X-Api-Key'] = token;
      }
      break;
    case 'shelfmark':
      if (isUserPassCredential(token)) {
        headers.Authorization = encodeBasicAuth(token);
      } else if (/^(bearer|basic)\s+/i.test(token)) {
        headers.Authorization = token;
        if (/^bearer\s+/i.test(token)) {
          headers['X-Api-Key'] = token.replace(/^bearer\s+/i, '').trim();
        }
      } else {
        headers['X-Api-Key'] = token;
        headers.Authorization = `Bearer ${token}`;
      }
      break;
    case 'suwayomi':
      if (isUserPassCredential(token)) {
        headers.Authorization = encodeBasicAuth(token);
      } else if (/^(bearer|basic)\s+/i.test(token)) {
        headers.Authorization = token;
      } else {
        headers.Authorization = `Bearer ${token}`;
      }
      break;
    case 'qbittorrent':
      // qBittorrent authenticates via SID session cookie (handled in directServiceFetch)
      break;
  }
  return headers;
}

const SESSION_CACHE_TTL_MS = 14 * 60 * 1000;
const qbitSidCache = new Map<string, { sid: string; expiresAt: number }>();
const kavitaJwtCache = new Map<string, { jwt: string; expiresAt: number }>();
const suwayomiJwtCache = new Map<string, { authHeader?: string; cookie?: string; expiresAt: number }>();
const shelfmarkCookieCache = new Map<string, { cookie: string; expiresAt: number }>();

function parseCookiePair(setCookieHeader: string | null, preferredName?: string): string | null {
  if (!setCookieHeader) return null;
  if (preferredName) {
    const re = new RegExp(`\\b(${preferredName}=[^;,\\s]+)`, 'i');
    const m = setCookieHeader.match(re);
    if (m?.[1]) return m[1];
  }
  const first = setCookieHeader.split(';')[0]?.trim();
  return first && first.includes('=') ? first : null;
}

async function resolveDirectQbitSession(
  baseUrl: string,
  credential: string,
  forceRefresh = false
): Promise<{ sid?: string; authError?: string }> {
  const creds = splitUserPass(credential, 'admin');
  if (!creds) return {};
  const cacheKey = `${baseUrl}::${creds.username}`;
  if (!forceRefresh) {
    const cached = qbitSidCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { sid: cached.sid };
    }
  }

  let origin = baseUrl;
  try {
    origin = new URL(baseUrl).origin;
  } catch {
    // keep baseUrl
  }

  const form = new URLSearchParams();
  form.set('username', creds.username);
  form.set('password', creds.password);

  try {
    const res = await nativeFetchWithTimeout(
      `${baseUrl}/api/v2/auth/login`,
      {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Origin: origin,
          Referer: `${baseUrl}/`,
        },
        body: form.toString(),
      },
      10000
    );
    const bodyText = (await res.text().catch(() => '')).trim();
    if (res.status === 403 || bodyText.toLowerCase().includes('banned')) {
      return { authError: `qBittorrent login blocked (HTTP ${res.status}): ${bodyText || 'IP banned or CSRF check failed'}` };
    }
    if (!res.ok || bodyText === 'Fails.') {
      return {
        authError:
          bodyText === 'Fails.'
            ? 'qBittorrent WebUI rejected username:password ("Fails.")'
            : `qBittorrent login failed (HTTP ${res.status})`,
      };
    }
    const cookiePair = parseCookiePair(res.headers.get('set-cookie'), 'SID');
    const sid = cookiePair ? cookiePair.replace(/^SID=/i, '') : 'browser-cookie';
    qbitSidCache.set(cacheKey, { sid, expiresAt: Date.now() + SESSION_CACHE_TTL_MS });
    return { sid };
  } catch (err) {
    return {
      authError: extractThrownErrorMessage(err, 'qBittorrent login request failed', [credential]),
    };
  }
}

async function resolveDirectKavitaJwt(baseUrl: string, rawKey: string): Promise<string | null> {
  let cleanKey = rawKey.trim().replace(/^bearer\s+/i, '').trim();
  if (!cleanKey) return null;
  if (cleanKey.includes('/opds/')) {
    cleanKey = cleanKey.split('/opds/').pop()?.replace(/\/+$/, '') || cleanKey;
  }
  if (cleanKey.split('.').length === 3) {
    return cleanKey;
  }

  const cacheKey = `${baseUrl}::${cleanKey}`;
  const cached = kavitaJwtCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.jwt;
  }

  try {
    const authUrl = new URL(`${baseUrl}/api/Plugin/authenticate`);
    authUrl.searchParams.set('apiKey', cleanKey);
    authUrl.searchParams.set('pluginName', 'Nocturne');
    const res = await nativeFetchWithTimeout(
      authUrl.toString(),
      { method: 'POST', headers: { Accept: 'application/json' } },
      8000
    );
    if (res.ok) {
      const json = (await res.json().catch(() => null)) as { token?: string } | null;
      const token = json?.token?.trim();
      if (token) {
        kavitaJwtCache.set(cacheKey, { jwt: token, expiresAt: Date.now() + SESSION_CACHE_TTL_MS });
        return token;
      }
    }
  } catch {
    // Fall back to raw key header if /api/Plugin/authenticate is unavailable
  }
  return null;
}

async function resolveDirectShelfmarkSession(
  baseUrl: string,
  credential: string,
  forceRefresh = false
): Promise<string | null> {
  if (!isUserPassCredential(credential)) return null;
  const creds = splitUserPass(credential);
  if (!creds) return null;
  const cacheKey = `${baseUrl}::${creds.username}`;
  if (!forceRefresh) {
    const cached = shelfmarkCookieCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.cookie;
    }
  }

  try {
    const res = await nativeFetchWithTimeout(
      `${baseUrl}/api/auth/login`,
      {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ username: creds.username, password: creds.password }),
      },
      10000
    );
    if (res.ok) {
      const pair = parseCookiePair(res.headers.get('set-cookie'));
      const cookie = pair || 'browser-cookie';
      shelfmarkCookieCache.set(cacheKey, {
        cookie,
        expiresAt: Date.now() + SESSION_CACHE_TTL_MS,
      });
      return cookie;
    }
  } catch {
    // Fall back to Basic Auth header
  }
  return null;
}

async function resolveDirectSuwayomiSession(
  baseUrl: string,
  credential: string,
  forceRefresh = false
): Promise<{ authHeader?: string; cookie?: string } | null> {
  if (!isUserPassCredential(credential)) return null;
  const creds = splitUserPass(credential);
  if (!creds) return null;
  const cacheKey = `${baseUrl}::${creds.username}`;
  if (!forceRefresh) {
    const cached = suwayomiJwtCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached;
    }
  }

  try {
    // Modern Suwayomi v1.1+/v2.x UI_LOGIN JWT GraphQL mutation
    const gqlRes = await nativeFetchWithTimeout(
      `${baseUrl}/api/graphql`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          query:
            'mutation Login($username: String!, $password: String!) { login(input: { username: $username, password: $password }) { accessToken } }',
          variables: { username: creds.username, password: creds.password },
        }),
      },
      8000
    );
    if (gqlRes.ok) {
      const json = (await gqlRes.json().catch(() => null)) as {
        data?: { login?: { accessToken?: string } };
      } | null;
      const accessToken = json?.data?.login?.accessToken?.trim();
      const cookie = parseCookiePair(gqlRes.headers.get('set-cookie')) ?? undefined;
      if (accessToken || cookie) {
        const entry = {
          authHeader: accessToken ? `Bearer ${accessToken}` : undefined,
          cookie,
          expiresAt: Date.now() + SESSION_CACHE_TTL_MS,
        };
        suwayomiJwtCache.set(cacheKey, entry);
        return entry;
      }
    }

    // Legacy Suwayomi SIMPLE_LOGIN session endpoint
    const loginRes = await nativeFetchWithTimeout(
      `${baseUrl}/api/v1/auth/login`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ user: creds.username, pass: creds.password }),
      },
      8000
    );
    if (loginRes.ok) {
      const cookie = parseCookiePair(loginRes.headers.get('set-cookie')) ?? 'browser-cookie';
      const entry = { cookie, expiresAt: Date.now() + SESSION_CACHE_TTL_MS };
      suwayomiJwtCache.set(cacheKey, entry);
      return entry;
    }
  } catch {
    // Keep Basic Auth header
  }
  return null;
}

export interface DirectServiceFetchOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  params?: Record<string, unknown>;
  body?: unknown;
  contentType?: string;
  timeoutMs?: number;
  suppressErrorLog?: boolean;
}

export interface DirectServiceFetchResponse<T = unknown> {
  ok: boolean;
  status_code: number;
  service: SelfHostedServiceId;
  data: T;
  error?: string;
  target_url?: string;
}

function isSuwayomiGraphqlAuthError(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  const errors = (data as { errors?: Array<{ message?: string }> }).errors;
  if (!Array.isArray(errors) || errors.length === 0) return false;
  return errors.some((e) =>
    /\b(unauthori[sz]ed|unauthenticated|authentication|login required|forbidden)\b/i.test(
      String(e?.message ?? '')
    )
  );
}

export async function directServiceFetch<T = unknown>(
  config: ServerServiceConfig,
  options: DirectServiceFetchOptions
): Promise<DirectServiceFetchResponse<T> | null> {
  const base = normalizeServiceBaseUrl(config.url);
  if (!base) return null;

  const method = (options.method ?? 'GET').toUpperCase() as NonNullable<
    DirectServiceFetchOptions['method']
  >;
  const cleanPath = options.path.startsWith('/') ? options.path : `/${options.path}`;
  let url: URL;
  try {
    url = new URL(`${base}${cleanPath}`);
  } catch {
    const badUrl = sanitizeDiagnosticUrl(`${base}${cleanPath}`);
    const msg = `Invalid service URL "${badUrl}"`;
    if (!options.suppressErrorLog) {
      logDownloadServiceFailure({
        service: config.id,
        mode: 'direct',
        method,
        targetUrl: badUrl,
        statusCode: 0,
        error: msg,
        secrets: [config.apiKey],
      });
    }
    return {
      ok: false,
      status_code: 0,
      service: config.id,
      data: null as T,
      error: msg,
      target_url: badUrl,
    };
  }

  if (options.params) {
    for (const [k, v] of Object.entries(options.params)) {
      if (v !== undefined && v !== null) {
        url.searchParams.set(k, String(v));
      }
    }
  }

  const targetUrlStr = url.toString();
  const safeTargetUrl = sanitizeDiagnosticUrl(targetUrlStr);
  const secrets = [config.apiKey];

  const headers = buildDirectServiceHeaders(config.id, config.apiKey, base);

  // Pre-authenticate stateful session services when credentials are provided
  if (config.id === 'kavita' && config.apiKey.trim()) {
    const jwt = await resolveDirectKavitaJwt(base, config.apiKey);
    if (jwt) {
      headers.Authorization = `Bearer ${jwt}`;
    }
  } else if (config.id === 'qbittorrent' && config.apiKey.trim()) {
    const qbitAuth = await resolveDirectQbitSession(base, config.apiKey, false);
    if (qbitAuth.authError) {
      if (!options.suppressErrorLog) {
        logDownloadServiceFailure({
          service: config.id,
          mode: 'direct',
          method,
          targetUrl: `${base}/api/v2/auth/login`,
          statusCode: 401,
          error: qbitAuth.authError,
          secrets,
        });
      }
      return {
        ok: false,
        status_code: 401,
        service: config.id,
        data: null as T,
        error: qbitAuth.authError,
        target_url: safeTargetUrl,
      };
    }
    if (qbitAuth.sid && qbitAuth.sid !== 'browser-cookie') {
      headers.Cookie = `SID=${qbitAuth.sid}`;
    }
  } else if (config.id === 'shelfmark' && isUserPassCredential(config.apiKey.trim())) {
    const smCookie = await resolveDirectShelfmarkSession(base, config.apiKey, false);
    if (smCookie && smCookie !== 'browser-cookie') {
      headers.Cookie = smCookie;
    }
  } else if (config.id === 'suwayomi' && isUserPassCredential(config.apiKey.trim())) {
    const cachedSuwa = suwayomiJwtCache.get(
      `${base}::${splitUserPass(config.apiKey)?.username ?? 'admin'}`
    );
    if (cachedSuwa && cachedSuwa.expiresAt > Date.now()) {
      if (cachedSuwa.authHeader) headers.Authorization = cachedSuwa.authHeader;
      if (cachedSuwa.cookie && cachedSuwa.cookie !== 'browser-cookie') {
        headers.Cookie = cachedSuwa.cookie;
      }
    }
  }

  let bodyPayload: string | undefined;
  if (options.body !== undefined && options.body !== null) {
    if (
      options.contentType === 'application/x-www-form-urlencoded' &&
      typeof options.body === 'object'
    ) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      const form = new URLSearchParams();
      for (const [k, v] of Object.entries(options.body as Record<string, unknown>)) {
        if (v !== undefined && v !== null) form.set(k, String(v));
      }
      bodyPayload = form.toString();
    } else {
      headers['Content-Type'] = options.contentType || 'application/json';
      bodyPayload =
        typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    }
  }

  const executeAttempt = async (reqHeaders: Record<string, string>) => {
    const res = await nativeFetchWithTimeout(
      targetUrlStr,
      {
        method,
        credentials: 'include',
        headers: reqHeaders,
        body: bodyPayload,
      },
      options.timeoutMs ?? 25000
    );
    const contentType = res.headers.get('content-type') || '';
    const lowerCt = contentType.toLowerCase();
    let data: unknown = null;
    if (lowerCt.includes('application/json') || lowerCt.includes('+json')) {
      data = await res.json().catch(() => null);
    } else {
      const text = await res.text().catch(() => '');
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = text;
      }
    }
    return { res, contentType, data };
  };

  try {
    let { res, contentType, data } = await executeAttempt(headers);

    // Automatic session refresh / login upgrade on 401/403
    if (
      config.id === 'qbittorrent' &&
      (res.status === 403 || res.status === 401) &&
      config.apiKey.trim()
    ) {
      const refreshed = await resolveDirectQbitSession(base, config.apiKey, true);
      if (refreshed.sid) {
        const retryHeaders = { ...headers };
        if (refreshed.sid !== 'browser-cookie') {
          retryHeaders.Cookie = `SID=${refreshed.sid}`;
        }
        ({ res, contentType, data } = await executeAttempt(retryHeaders));
      }
    } else if (
      config.id === 'suwayomi' &&
      isUserPassCredential(config.apiKey.trim()) &&
      (res.status === 401 || res.status === 403 || isSuwayomiGraphqlAuthError(data))
    ) {
      const suwaSession = await resolveDirectSuwayomiSession(base, config.apiKey, true);
      if (suwaSession) {
        const retryHeaders = { ...headers };
        if (suwaSession.authHeader) retryHeaders.Authorization = suwaSession.authHeader;
        if (suwaSession.cookie && suwaSession.cookie !== 'browser-cookie') {
          retryHeaders.Cookie = suwaSession.cookie;
        }
        ({ res, contentType, data } = await executeAttempt(retryHeaders));
      }
    } else if (
      config.id === 'shelfmark' &&
      isUserPassCredential(config.apiKey.trim()) &&
      (res.status === 401 || res.status === 403 || isHtmlResponsePayload(data, contentType))
    ) {
      const smCookie = await resolveDirectShelfmarkSession(base, config.apiKey, true);
      if (smCookie) {
        const retryHeaders = { ...headers };
        if (smCookie !== 'browser-cookie') retryHeaders.Cookie = smCookie;
        ({ res, contentType, data } = await executeAttempt(retryHeaders));
      }
    }

    const htmlOnApi = res.ok && isHtmlResponsePayload(data, contentType);
    const ok = res.ok && !htmlOnApi;
    const errorDetail = ok
      ? undefined
      : extractUpstreamErrorDetail(
          data,
          htmlOnApi
            ? 'Received HTML instead of JSON API response (check Tailscale Serve route or login auth)'
            : `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`,
          secrets
        );

    if (!ok && !options.suppressErrorLog) {
      logDownloadServiceFailure({
        service: config.id,
        mode: 'direct',
        method,
        targetUrl: safeTargetUrl,
        statusCode: res.status,
        error: errorDetail || `HTTP ${res.status}`,
        secrets,
      });
    } else if (ok) {
      clearServiceDiagnosticError(config.id);
    }

    return {
      ok,
      status_code: res.status,
      service: config.id,
      data: data as T,
      error: errorDetail,
      target_url: safeTargetUrl,
    };
  } catch (err) {
    const rawMsg = extractThrownErrorMessage(err, 'Connection failed', secrets);
    const lower = rawMsg.toLowerCase();
    let friendly = rawMsg;
    if (
      typeof window !== 'undefined' &&
      window.location?.protocol === 'https:' &&
      targetUrlStr.startsWith('http://') &&
      !targetUrlStr.startsWith('http://localhost') &&
      !targetUrlStr.startsWith('http://127.0.0.1')
    ) {
      friendly = `Blocked by browser Mixed Content (HTTP target from HTTPS app) — use your Tailscale Serve https:// URL`;
    } else if (lower === 'failed to fetch' || lower === 'load failed' || lower.includes('networkerror')) {
      friendly = `Network/CORS/TLS failure reaching ${safeTargetUrl} (${rawMsg})`;
    }

    if (!options.suppressErrorLog) {
      logDownloadServiceFailure({
        service: config.id,
        mode: 'direct',
        method,
        targetUrl: safeTargetUrl,
        statusCode: 0,
        error: friendly,
        secrets,
      });
    }
    return {
      ok: false,
      status_code: 0,
      service: config.id,
      data: null as T,
      error: friendly,
      target_url: safeTargetUrl,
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
  const cleanKavitaKey = token.includes('/opds/')
    ? token.split('/opds/').pop()?.replace(/\/+$/, '') || token
    : token;
  return `${base}${cleanPath}${sep}apiKey=${encodeURIComponent(cleanKavitaKey)}`;
}

interface ServiceHealthProbe {
  method?: 'GET' | 'POST';
  path: string;
  body?: unknown;
  /** True when the endpoint is public/unauthenticated (must not mask an earlier 401/403) */
  unauthenticated?: boolean;
}

const SERVICE_HEALTH_PROBES: Record<SelfHostedServiceId, ServiceHealthProbe[]> = {
  kavita: [{ path: '/api/Library/libraries' }, { path: '/api/Server/server-info' }],
  audiobookshelf: [{ path: '/api/libraries' }, { path: '/ping', unauthenticated: true }],
  shelfmark: [
    // Probe authenticated API endpoints BEFORE /api/health so missing/invalid API keys aren't masked
    { path: '/api/release-sources' },
    { path: '/api/status' },
    { path: '/api/stats' },
    { path: '/api/search?query=test' },
    { path: '/api/health', unauthenticated: true },
  ],
  suwayomi: [
    {
      method: 'POST',
      path: '/api/graphql',
      body: { query: '{ aboutServer { name version } sources { nodes { id } } }' },
    },
    { method: 'POST', path: '/api/graphql', body: { query: '{ aboutServer { name version } }' } },
    { path: '/api/v1/source/list' },
    { path: '/api/v1/settings/about' },
  ],
  prowlarr: [{ path: '/api/v1/system/status' }, { path: '/api/v1/indexer' }],
  qbittorrent: [{ path: '/api/v2/app/version' }, { path: '/api/v2/transfer/info' }],
  readarr: [{ path: '/api/v1/system/status' }],
};

function isProbePayloadValid(id: SelfHostedServiceId, data: unknown): { valid: boolean; reason?: string } {
  if (isHtmlResponsePayload(data)) {
    return {
      valid: false,
      reason: 'Received HTML instead of API response (check Tailscale Serve URL/subpath or WebUI auth)',
    };
  }
  if (id === 'suwayomi' && data && typeof data === 'object' && !Array.isArray(data)) {
    const obj = data as { data?: unknown; errors?: Array<{ message?: string }> };
    if (Array.isArray(obj.errors) && obj.errors.length > 0 && !obj.data) {
      return {
        valid: false,
        reason: `Suwayomi GraphQL error: ${obj.errors[0]?.message || 'Unauthorized or invalid query'}`,
      };
    }
  }
  if (id === 'qbittorrent' && typeof data === 'string') {
    const lower = data.trim().toLowerCase();
    if (lower === 'forbidden' || lower === 'unauthorized') {
      return { valid: false, reason: `qBittorrent returned "${data.trim()}" — check WebUI user:pass` };
    }
  }
  return { valid: true };
}

export async function testServerServiceConnection(
  config: ServerServiceConfig,
  options?: {
    homeServerProxy?: (
      id: SelfHostedServiceId,
      path: string,
      init?: { method?: 'GET' | 'POST'; body?: unknown }
    ) => Promise<{
      ok: boolean;
      status_code?: number;
      data?: unknown;
      error?: string;
      target_url?: string;
    } | null>;
  }
): Promise<{
  status: ServerServiceStatus;
  latencyMs: number;
  error?: string;
  statusCode?: number;
  targetUrl?: string;
}> {
  const hasDirectUrl = Boolean(config.url.trim());
  const probes = SERVICE_HEALTH_PROBES[config.id];
  const started = performance.now();
  const svcLabel = SERVER_SERVICE_DEFINITIONS[config.id]?.name ?? config.id;

  if (hasDirectUrl) {
    let lastError = 'Unreachable';
    let lastStatusCode = 0;
    let lastTargetUrl = sanitizeDiagnosticUrl(normalizeServiceBaseUrl(config.url));

    for (let i = 0; i < probes.length; i += 1) {
      const probe = probes[i];
      if (probe.unauthenticated && (lastStatusCode === 401 || lastStatusCode === 403)) {
        // Never allow an unauthenticated /api/health endpoint to mask an earlier 401/403
        continue;
      }
      const isLastProbe = i === probes.length - 1;
      const res = await directServiceFetch(config, {
        method: probe.method ?? 'GET',
        path: probe.path,
        body: probe.body,
        timeoutMs: 12000,
        suppressErrorLog: !isLastProbe,
      });

      if (res?.target_url) lastTargetUrl = res.target_url;
      if (typeof res?.status_code === 'number') lastStatusCode = res.status_code;

      if (res?.ok) {
        const validation = isProbePayloadValid(config.id, res.data);
        if (validation.valid) {
          clearServiceDiagnosticError(config.id);
          return {
            status: 'connected',
            latencyMs: Math.max(1, Math.round(performance.now() - started)),
            statusCode: res.status_code,
            targetUrl: res.target_url,
          };
        }
        lastError = validation.reason || 'Invalid API response';
        if (isSuwayomiGraphqlAuthError(res.data)) {
          lastStatusCode = 401;
          break;
        }
        continue;
      }

      if (res?.status_code === 401 || res?.status_code === 403) {
        const authMsg = formatServiceFailureMessage({
          serviceName: svcLabel,
          statusCode: res.status_code,
          targetUrl: res.target_url,
          error: res.error || 'Authentication failed — check API key / credentials',
        });
        logDownloadServiceFailure({
          service: config.id,
          mode: 'direct',
          method: probe.method ?? 'GET',
          targetUrl: res.target_url || lastTargetUrl,
          statusCode: res.status_code,
          error: res.error || 'Authentication failed',
          secrets: [config.apiKey],
        });
        return {
          status: 'unreachable',
          latencyMs: 0,
          error: authMsg,
          statusCode: res.status_code,
          targetUrl: res.target_url,
        };
      }

      if (res?.error) {
        lastError = res.error;
      }
    }

    const formatted = formatServiceFailureMessage({
      serviceName: svcLabel,
      statusCode: lastStatusCode,
      targetUrl: lastTargetUrl,
      error: lastError,
    });
    logDownloadServiceFailure({
      service: config.id,
      mode: 'direct',
      method: 'GET',
      targetUrl: lastTargetUrl,
      statusCode: lastStatusCode,
      error: lastError,
      secrets: [config.apiKey],
    });
    return {
      status: 'unreachable',
      latencyMs: 0,
      error: formatted,
      statusCode: lastStatusCode,
      targetUrl: lastTargetUrl,
    };
  }

  if (options?.homeServerProxy) {
    let lastStatusCode = 0;
    let lastTargetUrl = `/api/companion/proxy/${config.id}`;
    let lastError = 'Service unreachable via Home Server';

    for (const probe of probes) {
      if (probe.unauthenticated && (lastStatusCode === 401 || lastStatusCode === 403)) {
        continue;
      }
      const res = await options.homeServerProxy(config.id, probe.path, {
        method: probe.method,
        body: probe.body,
      });
      if (res?.target_url) lastTargetUrl = res.target_url;
      else lastTargetUrl = `/api/companion/proxy/${config.id} -> ${probe.path}`;
      if (typeof res?.status_code === 'number') lastStatusCode = res.status_code;

      if (res?.ok) {
        const validation =
          res.data !== undefined ? isProbePayloadValid(config.id, res.data) : { valid: true };
        if (validation.valid) {
          clearServiceDiagnosticError(config.id);
          return {
            status: 'connected',
            latencyMs: Math.max(1, Math.round(performance.now() - started)),
            statusCode: res.status_code ?? 200,
            targetUrl: lastTargetUrl,
          };
        }
        lastError = validation.reason || lastError;
        continue;
      }

      const extracted = extractUpstreamErrorDetail(res?.data, res?.error);
      if (extracted) lastError = extracted;

      if (res?.status_code === 401 || res?.status_code === 403) {
        const authMsg = formatServiceFailureMessage({
          serviceName: `${svcLabel} via pos-agent`,
          statusCode: res.status_code,
          targetUrl: lastTargetUrl,
          error: extracted || 'Authentication failed on Home Server — check server API key/credentials',
        });
        return {
          status: 'unreachable',
          latencyMs: 0,
          error: authMsg,
          statusCode: res.status_code,
          targetUrl: lastTargetUrl,
        };
      }
    }

    return {
      status: 'unreachable',
      latencyMs: 0,
      error: formatServiceFailureMessage({
        serviceName: `${svcLabel} via pos-agent`,
        statusCode: lastStatusCode,
        targetUrl: lastTargetUrl,
        error: lastError,
      }),
      statusCode: lastStatusCode,
      targetUrl: lastTargetUrl,
    };
  }

  return {
    status: 'not_configured',
    latencyMs: 0,
    error: 'Enter a Tailscale Serve / server URL or link Power of Simple Home Server first',
  };
}
