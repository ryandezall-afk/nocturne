import {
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
} from '../types/nocturne';
import {
  makeSampleChapters,
  MOCK_DISCOVER_CATALOG,
  MOCK_LIBRARY,
  MOCK_QUEUE,
  MOCK_SERIES,
  MOCK_SERVER_SESSION,
  MOCK_SOURCE_PRESETS,
  MOCK_SOURCES,
  MOCK_STORAGE_SNAPSHOT,
  SAMPLE_MANGA_PAGES,
} from '../data/mockData';

/**
 * Backend Handoff Switch:
 * Flip USE_MOCK_DATA to `false` when wiring Nocturne to a live Power of Simple backend.
 * All UI screens gracefully handle empty arrays and loading states when false.
 */
export const USE_MOCK_DATA = true;

const API_BASE = '/api';

async function safeFetchJson<T>(path: string, init?: RequestInit): Promise<T | null> {
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
      ...init,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export interface AuthService {
  signInWithCredentials(payload: {
    serverUrl: string;
    username: string;
    password: string;
  }): Promise<PowerOfSimpleSession>;
  signInWithQr(qrToken: string): Promise<PowerOfSimpleSession>;
  demoQuickConnect(): Promise<PowerOfSimpleSession>;
  testConnection(session: PowerOfSimpleSession): Promise<{ ok: boolean; latencyMs: number }>;
  disconnect(): Promise<void>;
}

export const authService: AuthService = {
  async signInWithCredentials({ serverUrl, username }) {
    if (!USE_MOCK_DATA) {
      const live = await safeFetchJson<PowerOfSimpleSession>('/auth/power-of-simple', {
        method: 'POST',
        body: JSON.stringify({ serverUrl, username }),
      });
      if (live) return live;
    }
    return {
      ...MOCK_SERVER_SESSION,
      serverUrl: serverUrl.trim() || MOCK_SERVER_SESSION.serverUrl,
      username: username.trim() || MOCK_SERVER_SESSION.username,
      latencyMs: 12 + Math.floor(Math.random() * 16),
    };
  },

  async signInWithQr(qrToken: string) {
    if (!USE_MOCK_DATA) {
      const live = await safeFetchJson<PowerOfSimpleSession>('/auth/power-of-simple/qr', {
        method: 'POST',
        body: JSON.stringify({ qrToken }),
      });
      if (live) return live;
    }
    return {
      ...MOCK_SERVER_SESSION,
      latencyMs: 11 + Math.floor(Math.random() * 14),
    };
  },

  async demoQuickConnect() {
    return {
      ...MOCK_SERVER_SESSION,
      latencyMs: 14,
    };
  },

  async testConnection(session: PowerOfSimpleSession) {
    if (!USE_MOCK_DATA) {
      const live = await safeFetchJson<{ ok: boolean; latencyMs: number }>('/auth/ping', {
        method: 'POST',
        body: JSON.stringify({ serverUrl: session.serverUrl }),
      });
      if (live) return live;
      return { ok: false, latencyMs: 0 };
    }
    return { ok: true, latencyMs: 10 + Math.floor(Math.random() * 19) };
  },

  async disconnect() {
    if (!USE_MOCK_DATA) {
      await safeFetchJson('/auth/logout', { method: 'POST' });
    }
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
  getSources(): Promise<SearchSource[]>;
  getSourcePresets(): Promise<SourcePreset[]>;
  searchCatalog(query?: string): Promise<DiscoverItem[]>;
  createSource(input: CreateSourceInput, nextPriority: number): Promise<SearchSource>;
  updateSource(source: SearchSource): Promise<SearchSource>;
  deleteSource(sourceId: string): Promise<void>;
  testSource(source: SearchSource): Promise<{ status: 'online' | 'error'; latencyMs: number }>;
}

export const discoverService: DiscoverService = {
  async getSources() {
    if (!USE_MOCK_DATA) {
      return (await safeFetchJson<SearchSource[]>('/discover/sources')) ?? [];
    }
    return MOCK_SOURCES;
  },

  async getSourcePresets() {
    if (!USE_MOCK_DATA) {
      return (await safeFetchJson<SourcePreset[]>('/discover/presets')) ?? [];
    }
    return MOCK_SOURCE_PRESETS;
  },

  async searchCatalog(query = '') {
    if (!USE_MOCK_DATA) {
      const q = encodeURIComponent(query);
      return (await safeFetchJson<DiscoverItem[]>(`/discover/search?q=${q}`)) ?? [];
    }
    return MOCK_DISCOVER_CATALOG;
  },

  async createSource(input, nextPriority) {
    const cleanUrl = input.url.trim();
    const created: SearchSource = {
      id: `src-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: input.name.trim(),
      subtitle:
        input.subtitle?.trim() ||
        (input.tier === 'server'
          ? `${input.protocol} Indexer${input.vpnProtected ? ' · ProtonVPN' : ''}`
          : 'Custom Direct Mirror'),
      url: cleanUrl,
      tier: input.tier,
      protocol: input.protocol,
      mediaTypes: input.mediaTypes.length > 0 ? input.mediaTypes : ['books'],
      priority: nextPriority,
      enabled: true,
      latencyMs: input.tier === 'server' ? 32 + Math.floor(Math.random() * 55) : 55 + Math.floor(Math.random() * 80),
      status: 'online',
      vpnProtected: input.tier === 'server' ? input.vpnProtected ?? true : false,
      apiKey: input.apiKey?.trim() || undefined,
      isCustom: true,
    };

    if (!USE_MOCK_DATA) {
      const live = await safeFetchJson<SearchSource>('/discover/sources', {
        method: 'POST',
        body: JSON.stringify(created),
      });
      if (live) return live;
    }
    return created;
  },

  async updateSource(source) {
    if (!USE_MOCK_DATA) {
      const live = await safeFetchJson<SearchSource>(`/discover/sources/${source.id}`, {
        method: 'PUT',
        body: JSON.stringify(source),
      });
      if (live) return live;
    }
    return source;
  },

  async deleteSource(sourceId) {
    if (!USE_MOCK_DATA) {
      await safeFetchJson(`/discover/sources/${sourceId}`, { method: 'DELETE' });
    }
  },

  async testSource(source) {
    if (!USE_MOCK_DATA) {
      const live = await safeFetchJson<{ status: 'online' | 'error'; latencyMs: number }>(
        `/discover/sources/${source.id}/test`,
        { method: 'POST' }
      );
      if (live) return live;
      return { status: 'error', latencyMs: 0 };
    }
    await new Promise((resolve) => window.setTimeout(resolve, 420));
    const looksInvalid = !/^https?:\/\//i.test(source.url.trim());
    if (looksInvalid) {
      return { status: 'error', latencyMs: 0 };
    }
    return {
      status: 'online',
      latencyMs:
        source.tier === 'server'
          ? 18 + Math.floor(Math.random() * 68)
          : 40 + Math.floor(Math.random() * 95),
    };
  },
};

export interface LibraryService {
  getLibrary(): Promise<LibraryBook[]>;
  getSeries(): Promise<SeriesCollection[]>;
  createImportedBook(input: {
    title: string;
    author: string;
    format: FileFormat;
    sizeMb?: number;
    coverTheme?: CoverTheme;
    durationHours?: number;
  }): Promise<LibraryBook>;
  syncLibrary(mode: ConnectionMode): Promise<{ syncedAt: number }>;
}

export const libraryService: LibraryService = {
  async getLibrary() {
    if (!USE_MOCK_DATA) {
      return (await safeFetchJson<LibraryBook[]>('/library')) ?? [];
    }
    return MOCK_LIBRARY;
  },

  async getSeries() {
    if (!USE_MOCK_DATA) {
      return (await safeFetchJson<SeriesCollection[]>('/library/series')) ?? [];
    }
    return MOCK_SERIES;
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
      coverTheme: input.coverTheme ?? (isManga ? 'akira' : isAudio ? 'expanse' : 'children-time'),
      location: 'local',
      cachedLocally: true,
      bitrate: isAudio ? '128kbps' : undefined,
      synopsis: `Imported ${input.format} file stored locally in your Nocturne on-device vault.`,
      year: new Date().getFullYear(),
      lastOpenedAt: Date.now(),
      chapters: isAudio || isManga
        ? undefined
        : makeSampleChapters(input.title, input.author, 'your local Nocturne reading vault'),
      mangaPages: isManga ? SAMPLE_MANGA_PAGES : undefined,
    };

    if (!USE_MOCK_DATA) {
      const saved = await safeFetchJson<LibraryBook>('/library/import', {
        method: 'POST',
        body: JSON.stringify(created),
      });
      if (saved) return saved;
    }

    return created;
  },

  async syncLibrary(mode) {
    if (!USE_MOCK_DATA && mode === 'connected') {
      await safeFetchJson('/library/sync', { method: 'POST' });
    }
    return { syncedAt: Date.now() };
  },
};

export interface QueueService {
  getQueue(): Promise<QueueItem[]>;
  buildQueueItem(
    item: DiscoverItem,
    origin: QueueOrigin,
    hasActiveDownload: boolean,
    releaseOverride?: SourceReleaseOption
  ): QueueItem;
}

export const queueService: QueueService = {
  async getQueue() {
    if (!USE_MOCK_DATA) {
      return (await safeFetchJson<QueueItem[]>('/queue')) ?? [];
    }
    return MOCK_QUEUE;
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
      speedMbps: origin === 'server' ? 6.4 : 3.9,
      etaLabel: hasActiveDownload ? 'Up Next · ~12s' : '00:18 left',
      coverTheme: item.coverTheme,
    };
  },
};

export interface StorageService {
  getSnapshot(): Promise<StorageSnapshot>;
  buildBackupPayload(books: LibraryBook[]): string;
}

export const storageService: StorageService = {
  async getSnapshot() {
    if (!USE_MOCK_DATA) {
      const live = await safeFetchJson<StorageSnapshot>('/storage/snapshot');
      if (live) return live;
      return {
        localCapacityGb: 128,
        localBaselineEpubGb: 0,
        localBaselineMangaGb: 0,
        localBaselineAudioGb: 0,
        localMountLabel: 'On-Device App Vault',
        serverMountPath: '/mnt/media',
        serverUsedTb: 0,
        serverTotalTb: 0,
      };
    }
    return MOCK_STORAGE_SNAPSHOT;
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
