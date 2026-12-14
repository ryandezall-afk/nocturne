import {
  ClaimStatusResult,
  ConnectionMode,
  CoverTheme,
  DiscoverItem,
  FileFormat,
  LibraryBook,
  PowerOfSimpleSession,
  QueueItem,
  QueueOrigin,
  SearchSource,
  SeriesCollection,
  SourceMediaType,
  SourcePreset,
  SourceReleaseOption,
  SourceTier,
  StorageSnapshot,
  SyncedServiceStatus,
} from '../types/nocturne';
import { makeSampleChapters, SAMPLE_MANGA_PAGES } from '../data/mockData';
import {
  claimQrSignInSession,
  createQrSignInSession,
  getConnectionDetails,
  getPrimaryServer,
  getSession,
  normalizeServerUrl,
  probeServerHealth,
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

const LOCAL_SOURCES_KEY = 'nocturne_sources_v1';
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

// Default direct on-device sources (always available in standalone mode)
const DEFAULT_DIRECT_SOURCES: SearchSource[] = [
  {
    id: 'gutenberg',
    name: 'Project Gutenberg',
    subtitle: 'Public Domain EPUB Catalog (Gutendex)',
    url: 'https://gutendex.com/books',
    tier: 'direct',
    protocol: 'API',
    mediaTypes: ['books'],
    priority: 1,
    enabled: true,
    latencyMs: 0,
    status: 'online',
  },
  {
    id: 'openlibrary',
    name: 'Open Library',
    subtitle: 'Direct Metadata & Public Books API',
    url: 'https://openlibrary.org/search.json',
    tier: 'direct',
    protocol: 'API',
    mediaTypes: ['books'],
    priority: 2,
    enabled: true,
    latencyMs: 0,
    status: 'online',
  },
  {
    id: 'mangadex',
    name: 'MangaDex',
    subtitle: 'Direct Manga Catalog & Chapters API',
    url: 'https://api.mangadex.org/manga',
    tier: 'direct',
    protocol: 'API',
    mediaTypes: ['manga'],
    priority: 3,
    enabled: true,
    latencyMs: 0,
    status: 'online',
  },
];

const BUILTIN_SOURCE_PRESETS: SourcePreset[] = [
  {
    id: 'preset-gutenberg',
    name: 'Project Gutenberg',
    subtitle: 'Public Domain EPUB Catalog (Gutendex)',
    url: 'https://gutendex.com/books',
    tier: 'direct',
    protocol: 'API',
    mediaTypes: ['books'],
    badge: 'Direct',
  },
  {
    id: 'preset-openlibrary',
    name: 'Open Library',
    subtitle: 'Open Books & Editions Search',
    url: 'https://openlibrary.org/search.json',
    tier: 'direct',
    protocol: 'API',
    mediaTypes: ['books'],
    badge: 'Direct',
  },
  {
    id: 'preset-mangadex',
    name: 'MangaDex',
    subtitle: 'Direct Manga API',
    url: 'https://api.mangadex.org/manga',
    tier: 'direct',
    protocol: 'API',
    mediaTypes: ['manga'],
    badge: 'Manga',
  },
  {
    id: 'preset-annas-archive',
    name: "Anna's Archive",
    subtitle: 'Direct Mirror · Books & Manga',
    url: 'https://annas-archive.org',
    tier: 'direct',
    protocol: 'HTTP',
    mediaTypes: ['books', 'manga'],
    badge: 'Mirror',
  },
  {
    id: 'preset-readarr-prowlarr',
    name: 'Readarr / Prowlarr Sync',
    subtitle: 'Auto-proxied via Power of Simple Home Server',
    url: '/api/companion/proxy/readarr',
    tier: 'server',
    protocol: 'Torznab',
    mediaTypes: ['books', 'audiobooks', 'manga'],
    vpnProtected: true,
    badge: 'Home Server',
  },
];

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
}

async function companionProxy<T = unknown>(
  serviceId: string,
  payload: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    path: string;
    params?: Record<string, unknown>;
    body?: unknown;
  },
  serverUrl?: string
): Promise<CompanionProxyResponse<T> | null> {
  try {
    const resp = await serverFetch(`/api/companion/proxy/${encodeURIComponent(serviceId)}`, {
      method: 'POST',
      serverUrl,
      body: JSON.stringify({
        method: payload.method ?? 'GET',
        path: payload.path,
        params: payload.params ?? null,
        body: payload.body ?? null,
      }),
    });
    if (!resp.ok) return null;
    return (await resp.json()) as CompanionProxyResponse<T>;
  } catch {
    return null;
  }
}

async function fetchCompanionServices(serverUrl?: string): Promise<CompanionServiceEntry[]> {
  try {
    const resp = await serverFetch('/api/companion/services', {
      method: 'GET',
      serverUrl,
    });
    if (!resp.ok) return [];
    const json = (await resp.json()) as { services?: CompanionServiceEntry[] };
    return Array.isArray(json.services) ? json.services : [];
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
  };

  const allowedIds = new Set(['readarr', 'audiobookshelf', 'qbittorrent', 'kavita', 'komga']);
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
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(`${normalized}/api/auth/claim-status`, {
          method: 'GET',
          signal: controller.signal,
        });
        if (!res.ok) return null;
        return (await res.json()) as ClaimStatusResult;
      } finally {
        window.clearTimeout(timer);
      }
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
  name: string;
  url: string;
  tier: SourceTier;
  protocol: SearchSource['protocol'];
  mediaTypes: SourceMediaType[];
  vpnProtected?: boolean;
  apiKey?: string;
  subtitle?: string;
}

export interface DiscoverService {
  getSources(isServerConnected?: boolean): Promise<SearchSource[]>;
  saveSources(sources: SearchSource[]): void;
  getSourcePresets(): Promise<SourcePreset[]>;
  searchCatalog(
    query?: string,
    options?: { isServerConnected?: boolean; enabledSources?: SearchSource[] }
  ): Promise<DiscoverItem[]>;
  createSource(input: CreateSourceInput, nextPriority: number): Promise<SearchSource>;
  updateSource(source: SearchSource): Promise<SearchSource>;
  deleteSource(sourceId: string): Promise<void>;
  testSource(source: SearchSource): Promise<{ status: 'online' | 'error'; latencyMs: number }>;
}

async function searchGutendex(query: string): Promise<DiscoverItem[]> {
  try {
    const url = query.trim()
      ? `https://gutendex.com/books?search=${encodeURIComponent(query.trim())}`
      : 'https://gutendex.com/books?sort=popular';
    const res = await fetch(url);
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: Array<{
        id: number;
        title: string;
        authors?: Array<{ name: string }>;
        summaries?: string[];
        download_count?: number;
        formats?: Record<string, string>;
      }>;
    };
    return (data.results ?? []).slice(0, 8).map((book) => {
      const author = book.authors?.[0]?.name ?? 'Unknown Author';
      const hasEpub = Boolean(book.formats?.['application/epub+zip']);
      const format: FileFormat = hasEpub ? 'EPUB' : 'PDF';
      const release: SourceReleaseOption = {
        id: `rel-gutenberg-${book.id}`,
        sourceId: 'gutenberg',
        sourceName: 'Project Gutenberg',
        sourceTier: 'direct',
        format,
        sizeLabel: '1.8 MB',
        sizeMb: 1.8,
        isDirect: true,
        qualityNote: 'Public Domain Direct',
      };
      return {
        id: `gutenberg-${book.id}`,
        title: book.title,
        author,
        kind: 'book',
        format,
        sizeLabel: '1.8 MB',
        sizeMb: 1.8,
        sourceId: 'gutenberg',
        sourceName: 'Project Gutenberg',
        sourceTier: 'direct',
        sourcesCount: 1,
        seeds: book.download_count ?? 0,
        coverTheme: pickCoverTheme(book.title),
        synopsis:
          book.summaries?.[0] ||
          `Public domain edition available directly from Project Gutenberg.`,
        year: 0,
        releases: [release],
      };
    });
  } catch {
    return [];
  }
}

async function searchOpenLibrary(query: string): Promise<DiscoverItem[]> {
  if (!query.trim()) return [];
  try {
    const res = await fetch(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(query.trim())}&limit=6`
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      docs?: Array<{
        key?: string;
        title?: string;
        author_name?: string[];
        first_publish_year?: number;
      }>;
    };
    return (data.docs ?? [])
      .filter((doc) => doc.title)
      .slice(0, 6)
      .map((doc, idx) => {
        const title = doc.title ?? 'Untitled';
        const author = doc.author_name?.[0] ?? 'Unknown Author';
        const id = `ol-${(doc.key ?? String(idx)).replace(/[^a-zA-Z0-9_-]/g, '')}`;
        const release: SourceReleaseOption = {
          id: `rel-${id}`,
          sourceId: 'openlibrary',
          sourceName: 'Open Library',
          sourceTier: 'direct',
          format: 'EPUB',
          sizeLabel: '2.4 MB',
          sizeMb: 2.4,
          isDirect: true,
          qualityNote: 'Open Library Direct',
        };
        return {
          id,
          title,
          author,
          kind: 'book',
          format: 'EPUB',
          sizeLabel: '2.4 MB',
          sizeMb: 2.4,
          sourceId: 'openlibrary',
          sourceName: 'Open Library',
          sourceTier: 'direct',
          sourcesCount: 1,
          seeds: 0,
          coverTheme: pickCoverTheme(title),
          synopsis: `Catalog entry indexed via Open Library.`,
          year: doc.first_publish_year ?? 0,
          releases: [release],
        };
      });
  } catch {
    return [];
  }
}

async function searchMangaDex(query: string): Promise<DiscoverItem[]> {
  if (!query.trim()) return [];
  try {
    const res = await fetch(
      `https://api.mangadex.org/manga?title=${encodeURIComponent(query.trim())}&limit=5`
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      data?: Array<{
        id: string;
        attributes?: {
          title?: Record<string, string>;
          description?: Record<string, string>;
          year?: number;
        };
      }>;
    };
    return (data.data ?? []).slice(0, 5).map((item) => {
      const titles = item.attributes?.title ?? {};
      const title = titles.en || Object.values(titles)[0] || 'Untitled Manga';
      const descriptions = item.attributes?.description ?? {};
      const synopsis =
        descriptions.en ||
        Object.values(descriptions)[0] ||
        'Direct manga series from MangaDex.';
      const release: SourceReleaseOption = {
        id: `rel-md-${item.id}`,
        sourceId: 'mangadex',
        sourceName: 'MangaDex',
        sourceTier: 'direct',
        format: 'CBZ',
        sizeLabel: '120 MB',
        sizeMb: 120,
        isDirect: true,
        qualityNote: 'Direct Chapters',
      };
      return {
        id: `mangadex-${item.id}`,
        title,
        author: 'MangaDex',
        kind: 'manga',
        format: 'CBZ',
        sizeLabel: '120 MB',
        sizeMb: 120,
        sourceId: 'mangadex',
        sourceName: 'MangaDex',
        sourceTier: 'direct',
        sourcesCount: 1,
        seeds: 0,
        coverTheme: pickCoverTheme(title),
        synopsis,
        year: item.attributes?.year ?? 0,
        releases: [release],
      };
    });
  } catch {
    return [];
  }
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
    }>
  >('readarr', {
    method: 'GET',
    path: '/api/v1/book/lookup',
    params: { term: query.trim() },
  });

  if (!resp?.ok || !Array.isArray(resp.data)) return [];
  return resp.data.slice(0, 10).map((b, idx) => {
    const title = b.title || 'Untitled Book';
    const author = b.author?.authorName || b.authorTitle || 'Unknown Author';
    const year = b.releaseDate ? new Date(b.releaseDate).getFullYear() || 0 : 0;
    const id = `readarr-${b.foreignBookId ?? b.id ?? idx}`;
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
      synopsis: b.overview || 'Indexed via your Power of Simple Readarr server.',
      year,
      releases: [release],
    };
  });
}

export const discoverService: DiscoverService = {
  async getSources(isServerConnected = false) {
    const stored = loadLocalJson<SearchSource[]>(LOCAL_SOURCES_KEY, DEFAULT_DIRECT_SOURCES);
    const localSources = stored.length > 0 ? stored : DEFAULT_DIRECT_SOURCES;

    if (!isServerConnected) {
      return localSources;
    }

    // Fetch live Readarr indexers through the companion proxy
    const proxyRes = await companionProxy<
      Array<{
        id: number;
        name: string;
        enableRss?: boolean;
        enableInteractiveSearch?: boolean;
        protocol?: string;
        priority?: number;
        fields?: Array<{ name: string; value?: unknown }>;
      }>
    >('readarr', {
      method: 'GET',
      path: '/api/v1/indexer',
    });

    if (!proxyRes?.ok || !Array.isArray(proxyRes.data)) {
      return localSources;
    }

    const serverSources: SearchSource[] = proxyRes.data.map((idx, i) => {
      const baseUrlField = idx.fields?.find((f) => f.name === 'baseUrl')?.value;
      const protocolRaw = String(idx.protocol ?? '').toLowerCase();
      const protocol: SearchSource['protocol'] =
        protocolRaw === 'usenet' ? 'Usenet' : protocolRaw === 'torrent' ? 'Torznab' : 'API';
      return {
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
      };
    });

    const nonSyncedLocal = localSources.filter((s) => !s.id.startsWith('readarr-idx-'));
    return [...nonSyncedLocal, ...serverSources];
  },

  saveSources(sources: SearchSource[]) {
    const persistable = sources.filter((s) => !s.id.startsWith('readarr-idx-'));
    saveLocalJson(LOCAL_SOURCES_KEY, persistable);
  },

  async getSourcePresets() {
    return BUILTIN_SOURCE_PRESETS;
  },

  async searchCatalog(query = '', options) {
    const isServerConnected = options?.isServerConnected ?? false;
    const enabledSources = options?.enabledSources ?? DEFAULT_DIRECT_SOURCES;
    const enabledIds = new Set(enabledSources.filter((s) => s.enabled).map((s) => s.id));

    const tasks: Promise<DiscoverItem[]>[] = [];
    if (enabledIds.has('gutenberg') || enabledSources.length === 0) {
      tasks.push(searchGutendex(query));
    }
    if (query.trim() && enabledIds.has('openlibrary')) {
      tasks.push(searchOpenLibrary(query));
    }
    if (query.trim() && enabledIds.has('mangadex')) {
      tasks.push(searchMangaDex(query));
    }
    if (query.trim() && isServerConnected) {
      tasks.push(searchReadarrServer(query));
    }

    const settled = await Promise.all(tasks);
    return settled.flat();
  },

  async createSource(input, nextPriority) {
    const cleanUrl = input.url.trim();
    const created: SearchSource = {
      id: `src-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: input.name.trim(),
      subtitle:
        input.subtitle?.trim() ||
        (input.tier === 'server'
          ? `${input.protocol} Indexer${input.vpnProtected ? ' · Home Server VPN' : ''}`
          : 'Custom Direct Source'),
      url: cleanUrl,
      tier: input.tier,
      protocol: input.protocol,
      mediaTypes: input.mediaTypes.length > 0 ? input.mediaTypes : ['books'],
      priority: nextPriority,
      enabled: true,
      latencyMs: 0,
      status: 'online',
      vpnProtected: input.tier === 'server' ? input.vpnProtected ?? true : false,
      apiKey: input.apiKey?.trim() || undefined,
      isCustom: true,
    };

    const existing = loadLocalJson<SearchSource[]>(LOCAL_SOURCES_KEY, DEFAULT_DIRECT_SOURCES);
    saveLocalJson(LOCAL_SOURCES_KEY, [...existing, created]);
    return created;
  },

  async updateSource(source) {
    const existing = loadLocalJson<SearchSource[]>(LOCAL_SOURCES_KEY, DEFAULT_DIRECT_SOURCES);
    const updated = existing.map((s) => (s.id === source.id ? source : s));
    saveLocalJson(LOCAL_SOURCES_KEY, updated);
    return source;
  },

  async deleteSource(sourceId) {
    const existing = loadLocalJson<SearchSource[]>(LOCAL_SOURCES_KEY, DEFAULT_DIRECT_SOURCES);
    saveLocalJson(
      LOCAL_SOURCES_KEY,
      existing.filter((s) => s.id !== sourceId)
    );
  },

  async testSource(source) {
    const started = performance.now();
    if (source.tier === 'server') {
      const res = await companionProxy('readarr', {
        method: 'GET',
        path: '/api/v1/system/status',
      });
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      return { status: res?.ok ? 'online' : 'error', latencyMs: res?.ok ? latencyMs : 0 };
    }

    const url = source.url.trim();
    if (!/^https?:\/\//i.test(url)) {
      return { status: 'error', latencyMs: 0 };
    }
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 5000);
      try {
        await fetch(url, { method: 'GET', mode: 'no-cors', signal: controller.signal });
        return {
          status: 'online',
          latencyMs: Math.max(1, Math.round(performance.now() - started)),
        };
      } finally {
        window.clearTimeout(timer);
      }
    } catch {
      return { status: 'error', latencyMs: 0 };
    }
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
  }): Promise<LibraryBook>;
  syncLibrary(mode: ConnectionMode): Promise<{ syncedAt: number; books?: LibraryBook[] }>;
}

async function fetchServerAudiobooks(primaryUrl: string): Promise<LibraryBook[]> {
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

      allAudio.push({
        id: `abs-${item.id}`,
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
  return resp.data.content.map((s) => {
    const title = s.metadata?.title || s.name || 'Untitled Manga';
    return {
      id: `komga-${s.id}`,
      title,
      author: 'Komga Library',
      kind: 'manga',
      format: 'CBZ',
      sizeLabel: s.booksCount ? `${s.booksCount} vols` : 'Server',
      sizeMb: 0,
      progress: 0,
      statusLabel: 'NEW',
      coverTheme: pickCoverTheme(title),
      location: 'server',
      cachedLocally: false,
      synopsis: s.metadata?.summary || 'Hosted on Komga via your Power of Simple Home Server.',
      year: 0,
      lastOpenedAt: 0,
      serviceSource: 'komga',
    };
  });
}

export const libraryService: LibraryService = {
  async getLibrary(isServerConnected = false) {
    const localBooks = loadLocalJson<LibraryBook[]>(LOCAL_LIBRARY_KEY, []);
    if (!isServerConnected) {
      return localBooks;
    }

    const primary = await getPrimaryServer();
    if (!primary) return localBooks;

    const services = await fetchCompanionServices(primary.server_url);
    const configured = new Set(services.filter((s) => s.configured).map((s) => s.id));

    const tasks: Promise<LibraryBook[]>[] = [];
    if (configured.has('audiobookshelf')) {
      tasks.push(fetchServerAudiobooks(primary.server_url));
    }
    if (configured.has('readarr')) {
      tasks.push(fetchServerReadarrBooks(primary.server_url));
    }
    if (configured.has('komga')) {
      tasks.push(fetchServerKomgaManga(primary.server_url));
    }

    const serverBooks = (await Promise.all(tasks)).flat();
    const localById = new Map(localBooks.map((b) => [b.id, b]));
    const merged: LibraryBook[] = [...localBooks];
    for (const sb of serverBooks) {
      if (!localById.has(sb.id)) {
        merged.push(sb);
      }
    }
    return merged;
  },

  saveLocalLibrary(books: LibraryBook[]) {
    const localOnly = books.filter((b) => b.location === 'local' || b.cachedLocally);
    saveLocalJson(LOCAL_LIBRARY_KEY, localOnly);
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
    const sizeMb = input.sizeMb ?? (isAudio ? 480 : isManga ? 132 : 3.6);
    const hours = input.durationHours ?? 10;

    const created: LibraryBook = {
      id: `lib-import-${Date.now()}`,
      title: input.title,
      author: input.author,
      kind: isAudio ? 'audiobook' : isManga ? 'manga' : 'book',
      format: input.format,
      sizeLabel: `${sizeMb >= 10 ? Math.round(sizeMb) : sizeMb.toFixed(1)} MB`,
      sizeMb,
      durationLabel: isAudio ? `${hours}h 00m` : undefined,
      durationSeconds: isAudio ? hours * 3600 : undefined,
      currentSeconds: isAudio ? 0 : undefined,
      currentChapter: isAudio ? 1 : undefined,
      totalChapters: isAudio ? Math.max(8, hours * 2) : undefined,
      progress: 0,
      statusLabel: 'NEW',
      coverTheme: input.coverTheme ?? pickCoverTheme(input.title),
      location: 'local',
      cachedLocally: true,
      bitrate: isAudio ? '128kbps' : undefined,
      synopsis: `Imported ${input.format} file stored locally in your Nocturne on-device vault.`,
      year: new Date().getFullYear(),
      lastOpenedAt: Date.now(),
      chapters:
        isAudio || isManga
          ? undefined
          : makeSampleChapters(input.title, input.author, 'your local Nocturne reading vault'),
      mangaPages: isManga ? SAMPLE_MANGA_PAGES : undefined,
      serviceSource: 'local',
    };

    const existing = loadLocalJson<LibraryBook[]>(LOCAL_LIBRARY_KEY, []);
    saveLocalJson(LOCAL_LIBRARY_KEY, [created, ...existing]);
    return created;
  },

  async syncLibrary(mode) {
    if (mode === 'connected') {
      const books = await libraryService.getLibrary(true);
      return { syncedAt: Date.now(), books };
    }
    return { syncedAt: Date.now() };
  },
};

export interface QueueService {
  getQueue(isServerConnected?: boolean): Promise<QueueItem[]>;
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

export const queueService: QueueService = {
  async getQueue(isServerConnected = false) {
    const localQueue = loadLocalJson<QueueItem[]>(LOCAL_QUEUE_KEY, []);
    if (!isServerConnected) {
      return localQueue;
    }

    const primary = await getPrimaryServer();
    if (!primary) return localQueue;

    const services = await fetchCompanionServices(primary.server_url);
    const configured = new Set(services.filter((s) => s.configured).map((s) => s.id));
    const serverQueue: QueueItem[] = [];

    if (configured.has('qbittorrent')) {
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
      >('qbittorrent', { method: 'GET', path: '/api/v2/torrents/info' }, primary.server_url);

      if (qbResp?.ok && Array.isArray(qbResp.data)) {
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
      }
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
    const endpoint =
      item.status === 'paused' ? '/api/v2/torrents/resume' : '/api/v2/torrents/pause';
    await companionProxy('qbittorrent', {
      method: 'POST',
      path: endpoint,
      params: { hashes: hash },
    });
  },

  async cancelServerTransfer(item: QueueItem) {
    if (!item.id.startsWith('qb-')) return;
    const hash = item.id.slice(3);
    await companionProxy('qbittorrent', {
      method: 'POST',
      path: '/api/v2/torrents/delete',
      params: { hashes: hash, deleteFiles: false },
    });
  },

  buildQueueItem(item, origin, hasActiveDownload, releaseOverride) {
    const chosenFormat = releaseOverride?.format ?? item.format;
    const chosenSizeLabel = releaseOverride?.sizeLabel ?? item.sizeLabel;
    const chosenSizeMb = releaseOverride?.sizeMb ?? item.sizeMb;
    const chosenSourceName = releaseOverride?.sourceName ?? item.sourceName;
    const chosenSeeds = releaseOverride?.seeds ?? item.seeds;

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
    };
  },
};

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

    const base: StorageSnapshot = {
      localCapacityGb,
      localBaselineEpubGb: 0,
      localBaselineMangaGb: 0,
      localBaselineAudioGb: 0,
      localMountLabel: 'On-Device App Vault',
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
