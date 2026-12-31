import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AppSettings,
  AudioPlayerState,
  BookmarkItem,
  ChapterProgressEntry,
  ClaimStatusResult,
  ConnectionMode,
  DiscoverFilter,
  DiscoverItem,
  HighlightItem,
  LibraryBook,
  PowerOfSimpleSession,
  QueueItem,
  QueueOrigin,
  SearchSource,
  SelfHostedServiceId,
  SeriesChapterEntry,
  SeriesCollection,
  ServerServiceConfig,
  ServerServicesState,
  SmartRoutingRules,
  SourcePreset,
  SourceReleaseOption,
  SourceResolutionSnapshot,
  SourceSearchStatus,
  StorageSnapshot,
  TabId,
  ToastMessage,
} from './types/nocturne';
import {
  authService,
  companionProxy,
  CreateSourceInput,
  discoverService,
  executeDirectDownload,
  executeServerDownload,
  fetchAdapterChapters,
  fetchAudiobookshelfPlayback,
  fetchSuwayomiChaptersForManga,
  getConfiguredHomeServerServiceIds,
  libraryService,
  loadPersistedLocalSources,
  queueService,
  resolveArchiveDownloadUrl,
  resolveLibriVoxTracks,
  seedConfiguredHomeServerServiceIds,
  storageService,
} from './services/api';
import {
  getServerChapterRequest,
  hasAnyServerDownloaderAvailable,
  normalizeServerRequestTitle,
  recordServerChapterRequest,
  resolveActiveDownloaderForMedia,
  type ServerChapterEntry,
} from './services/serverChapterRequests';
import { SendToServerChapterModal } from './components/SendToServerChapterModal';
import {
  hasDirectServiceConfig,
  loadServerServicesState,
  saveServerServicesState,
  syncAutoPreferServerDownloaders,
  testServerServiceConnection,
} from './services/serverServices';
import {
  clearVaultCategory,
  deleteChapterBlobs,
  deleteVaultBlobOnly,
  deleteVaultBook,
  getAudioChapterBlob,
} from './services/localVault';
import { downloadSeriesChapterToVault } from './services/chapterDownloader';
import {
  buildSmartImportedLibraryBook,
  detectMissingChapters,
  smartCompleteSeriesChapters,
  sortSeriesChaptersNaturally,
  sourceEntryToSeriesChapters,
} from './services/seriesCompletion';
import { evaluateResolvedSources } from './services/smartPick';
import { resolveSourcesForItem } from './services/sourceResolver';
import { readDeviceFileAsBlob } from './services/deviceFolder';
import {
  areSameLibraryBook,
  clearDeletedLibraryTombstone,
  createStreamLibraryBook,
  dedupeLibraryBooks,
  deleteLibraryItemCompletely,
  isBookOffline,
  libraryBookToCloudInput,
  markChaptersDownloaded,
  markChaptersRemovedOffline,
  mergeLibraryWithCloud,
  toggleBookToOffline,
  toggleBookToOnline,
  upsertLibraryBook,
} from './services/librarySync';
import { lookupFallbackCover } from './services/coverFetcher';
import {
  advanceAudioChapterTransition,
  computeChapterPlaybackMetrics,
  getAudioChapters,
  hasCrossedSingleFileChapterBoundary,
  updateAudioChapterProgressMap,
} from './services/audioChapterUtils';
import { relinkDeviceFolderFiles } from './services/deviceFolder';
import {
  checkForAppUpdate,
  shouldRunAutoUpdateCheck,
  type AppUpdateInfo,
} from './lib/updates';
import {
  addNocturneBookmark,
  deleteNocturneBookmark,
  deleteNocturneLibraryItem,
  getProfile,
  initNocturneEcosystem,
  listNocturneBookmarks,
  listNocturneProgress,
  onAuthStateChange,
  syncNocturneLibrary,
  syncPreferences,
  upsertNocturneLibraryItem,
  upsertNocturneProgress,
  type EcosystemConnectionState,
} from './lib/ecosystem';
import { DEFAULT_SMART_ROUTING } from './data/mockData';
import { NavigationShell } from './components/NavigationShell';
import { PowerOfSimpleModal } from './components/PowerOfSimpleModal';
import { DiscoverScreen } from './components/DiscoverScreen';
import { LibraryScreen } from './components/LibraryScreen';
import { AudioScreen } from './components/AudioScreen';
import { SettingsScreen, SettingsSubTab } from './components/SettingsScreen';
import { resolveNavigationTarget, type AppNavDestination } from './lib/navigation';
import {
  loadUsageStats,
  recordBookCompletion,
  recordListeningActivity,
  recordReadingActivity,
  saveUsageStats,
  type UsageStatsStore,
} from './services/usageStats';
import { SourceManagerModal } from './components/SourceManagerModal';
import { EpubReader } from './components/EpubReader';
import { MangaReader } from './components/MangaReader';

initNocturneEcosystem();

const STORAGE_KEY = 'nocturne_companion_v2';

const DEFAULT_SETTINGS: AppSettings = {
  appearance: 'dark',
  textSize: 'default',
  autoCacheActiveBooks: true,
  autoOffloadFinishedManga: true,
  wifiOnlySync: true,
  smartRouting: DEFAULT_SMART_ROUTING,
  serverChapterBatchMode: 'ask',
  serverChapterDefaultCount: 10,
  serverChapterPickStyle: 'count',
};

const EMPTY_STORAGE_SNAPSHOT: StorageSnapshot = {
  localCapacityGb: 128,
  localBaselineEpubGb: 0,
  localBaselineMangaGb: 0,
  localBaselineAudioGb: 0,
  localMountLabel: 'On-Device App Vault',
  serverMountPath: '/mnt/media',
  serverUsedTb: 0,
  serverTotalTb: 0,
};

interface PersistedPreferences {
  connectionMode: ConnectionMode;
  session: PowerOfSimpleSession | null;
  settings: AppSettings;
  highlights: HighlightItem[];
  bookmarks: BookmarkItem[];
}

function loadPreferences(): PersistedPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedPreferences>;
      return {
        connectionMode:
          parsed.connectionMode === 'connected' && parsed.session
            ? 'connected'
            : 'standalone',
        session: parsed.session ?? null,
        settings: {
          ...DEFAULT_SETTINGS,
          ...(parsed.settings ?? {}),
          smartRouting: {
            ...DEFAULT_SMART_ROUTING,
            ...(parsed.settings?.smartRouting ?? {}),
          },
        },
        highlights: parsed.highlights ?? [],
        bookmarks: parsed.bookmarks ?? [],
      };
    }
  } catch {
    // Fallback to clean standalone defaults
  }
  return {
    connectionMode: 'standalone',
    session: null,
    settings: DEFAULT_SETTINGS,
    highlights: [],
    bookmarks: [],
  };
}

export default function App() {
  const initialPrefs = useMemo(() => loadPreferences(), []);

  const [activeTab, setActiveTab] = useState<TabId>('discover');
  const [settingsSubTab, setSettingsSubTab] = useState<SettingsSubTab>('general');
  const [usageStats, setUsageStats] = useState<UsageStatsStore>(() => loadUsageStats());

  const navigateTo = useCallback((destination: AppNavDestination) => {
    const target = resolveNavigationTarget(destination);
    if (target.settingsSubTab) {
      setSettingsSubTab(target.settingsSubTab);
    }
    setActiveTab(target.tab);
  }, []);
  const [ecosystemState, setEcosystemState] = useState<EcosystemConnectionState>('standalone');
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [accountDisplayName, setAccountDisplayName] = useState<string | null>(null);
  const [session, setSession] = useState<PowerOfSimpleSession | null>(null);
  const [unclaimedServer, setUnclaimedServer] = useState<{
    url: string;
    status: ClaimStatusResult;
  } | null>(null);
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [sourceManagerModalOpen, setSourceManagerModalOpen] = useState(false);

  const connectionMode: ConnectionMode =
    ecosystemState === 'server_connected' && !!session ? 'connected' : 'standalone';
  const progressSyncTimersRef = useRef<Map<string, number>>(new Map());
  const initialPersistedSources = useMemo(() => loadPersistedLocalSources(), []);
  const sourcesRef = useRef<SearchSource[]>(initialPersistedSources);

  const [isLoadingData, setIsLoadingData] = useState(true);
  const [isSearching, setIsSearching] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [pendingSourcesCount, setPendingSourcesCount] = useState(0);
  const [searchStatuses, setSearchStatuses] = useState<SourceSearchStatus[]>([]);
  const [searchPage, setSearchPage] = useState(1);
  const [searchHasMore, setSearchHasMore] = useState(false);
  const searchRequestIdRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const activeSearchQueryRef = useRef('');
  const activeKindFilterRef = useRef<DiscoverFilter>('all');
  const activeBrowseSourceRef = useRef<string | undefined>(undefined);
  const [sources, setSources] = useState<SearchSource[]>(initialPersistedSources);
  const [presets, setPresets] = useState<SourcePreset[]>([]);
  const [catalog, setCatalog] = useState<DiscoverItem[]>([]);
  const [library, setLibrary] = useState<LibraryBook[]>([]);
  const [series, setSeries] = useState<SeriesCollection[]>([]);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [storageSnapshot, setStorageSnapshot] = useState<StorageSnapshot>(
    EMPTY_STORAGE_SNAPSHOT
  );

  const [settings, setSettings] = useState<AppSettings>(initialPrefs.settings);
  const [serverServices, setServerServices] = useState<ServerServicesState>(() =>
    loadServerServicesState()
  );
  const [serverPromptState, setServerPromptState] = useState<{
    open: boolean;
    item: DiscoverItem | null;
    release?: SourceReleaseOption;
    libraryBookId?: string;
    title: string;
    author?: string;
    kind: DiscoverItem['kind'];
    coverImageUrl?: string;
    coverTheme?: LibraryBook['coverTheme'];
    backendId: string;
    backendName: string;
    chapters: ServerChapterEntry[];
    loadingChapters: boolean;
    alreadySentIds: string[];
    mangaId?: string;
  }>({
    open: false,
    item: null,
    title: '',
    kind: 'book',
    backendId: 'server',
    backendName: 'Home Server',
    chapters: [],
    loadingChapters: false,
    alreadySentIds: [],
  });
  const [highlights, setHighlights] = useState<HighlightItem[]>(initialPrefs.highlights);
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>(initialPrefs.bookmarks);

  const [activeReaderBookId, setActiveReaderBookId] = useState<string | null>(null);
  const [ephemeralReaderBook, setEphemeralReaderBook] = useState<LibraryBook | null>(null);
  const [ephemeralAudioBook, setEphemeralAudioBook] = useState<LibraryBook | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const libraryRef = useRef<LibraryBook[]>([]);
  libraryRef.current = library;

  // In-app GitHub Releases updater state
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const handleCheckUpdates = useCallback(async () => {
    setCheckingUpdate(true);
    setUpdateError(null);
    try {
      const res = await checkForAppUpdate();
      if (res.info) setUpdateInfo(res.info);
      if (res.error) setUpdateError(res.error);
    } finally {
      setCheckingUpdate(false);
    }
  }, []);

  // Throttled automatic update check on app launch
  useEffect(() => {
    if (shouldRunAutoUpdateCheck()) {
      void handleCheckUpdates();
    }
  }, [handleCheckUpdates]);

  const [audioPlayer, setAudioPlayer] = useState<AudioPlayerState>({
    activeBookId: null,
    isPlaying: false,
    playbackRate: 1.0,
    sleepTimerMinutes: null,
    sleepTimerRemainingSec: null,
    sleepTimerEndOfChapter: false,
    isSheetOpen: false,
  });
  const [audioLiveDurationSec, setAudioLiveDurationSec] = useState<number | undefined>(undefined);
  const audioPlayerRef = useRef<AudioPlayerState>(audioPlayer);
  audioPlayerRef.current = audioPlayer;

  const pushToast = useCallback((msg: Omit<ToastMessage, 'id'>) => {
    setToast({ id: `toast-${Date.now()}`, ...msg });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const durationMs = toast.tone === 'amber' ? 8000 : 3800;
    const timer = window.setTimeout(() => setToast(null), durationMs);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Sync cloud profile preferences, persistent Nocturne library, progress & bookmarks whenever signed in
  // Works for BOTH `cloud_synced` (no server) AND `server_connected` users.
  const syncCloudStateFromSupabase = useCallback(async () => {
    try {
      const localCloudInputs = libraryRef.current.map(libraryBookToCloudInput);
      const [profile, cloudLibraryRows, progressRows, cloudBookmarks] = await Promise.all([
        getProfile().catch(() => null),
        syncNocturneLibrary(localCloudInputs).catch(() => []),
        listNocturneProgress().catch(() => []),
        listNocturneBookmarks().catch(() => []),
      ]);

      if (profile) {
        if (profile.username) {
          setAccountDisplayName(profile.username);
        }
        setSettings((prev) => ({
          ...prev,
          appearance: profile.theme_preference ?? prev.appearance,
          textSize: profile.text_size ?? prev.textSize,
        }));
      }

      if (cloudLibraryRows.length > 0 || progressRows.length > 0) {
        const progressByKey = new Map(progressRows.map((row) => [row.item_key, row]));
        setLibrary((prev) => {
          const merged =
            cloudLibraryRows.length > 0
              ? mergeLibraryWithCloud(prev, cloudLibraryRows)
              : prev;
          return merged.map((book) => {
            const match = progressByKey.get(book.id);
            if (!match) return book;
            const pct = Math.max(book.progress ?? 0, Math.round(match.percent_complete));
            const sec =
              book.kind === 'audiobook' && match.current_location
                ? Math.max(book.currentSeconds ?? 0, Number(match.current_location) || 0)
                : book.currentSeconds;
            return {
              ...book,
              progress: pct,
              currentSeconds: sec,
              statusLabel:
                pct >= 100
                  ? '100% DONE'
                  : pct <= 0
                  ? 'NEW'
                  : book.kind === 'audiobook'
                  ? `${pct}% LISTENED`
                  : `${pct}% READ`,
            };
          });
        });
      }

      if (cloudBookmarks.length > 0) {
        setBookmarks((prev) => {
          const existingKeys = new Set(prev.map((b) => `${b.bookId}:${b.chapterIndex}:${b.pageIndex}`));
          const additions: BookmarkItem[] = [];
          for (const cb of cloudBookmarks) {
            const [chapStr, pageStr] = cb.location.split(':');
            const chapterIndex = Number(chapStr) || 0;
            const pageIndex = Number(pageStr) || 0;
            const key = `${cb.item_key}:${chapterIndex}:${pageIndex}`;
            if (!existingKeys.has(key)) {
              additions.push({
                id: `bm-cloud-${cb.id}`,
                cloudId: cb.id,
                bookId: cb.item_key,
                chapterIndex,
                pageIndex,
                label: cb.note || `Page ${pageIndex + 1}`,
                createdAt: cb.created_at,
              });
            }
          }
          return additions.length > 0 ? [...additions, ...prev] : prev;
        });
      }
    } catch {
      // Cloud sync is best-effort; standalone data remains intact
    }
  }, []);

  // Hydrate unified Supabase Auth + automatic user_servers discovery on launch & auth changes
  useEffect(() => {
    let cancelled = false;

    async function refreshEcosystem() {
      const { details, session: posSession } = await authService.hydrateEcosystemSession();
      if (cancelled) return;
      setEcosystemState(details.state);
      setAccountEmail(details.session?.user?.email ?? null);
      const meta = details.session?.user?.user_metadata as
        | { display_name?: string; full_name?: string; name?: string }
        | undefined;
      setAccountDisplayName(meta?.display_name || meta?.full_name || meta?.name || null);
      setSession(posSession);
      if (details.state !== 'standalone') {
        void syncCloudStateFromSupabase();
      }
    }

    void refreshEcosystem();
    const unsubscribe = onAuthStateChange((_event, nextAuthSession) => {
      if (cancelled) return;
      if (!nextAuthSession) {
        setEcosystemState('standalone');
        setAccountEmail(null);
        setAccountDisplayName(null);
        setSession(null);
        setUnclaimedServer(null);
        return;
      }
      void refreshEcosystem();
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [syncCloudStateFromSupabase]);

  // Hydrate all screens through the typed API service layer whenever connection mode changes
  useEffect(() => {
    let cancelled = false;
    const isServerConnected = ecosystemState === 'server_connected';

    async function hydrate() {
      setIsLoadingData(true);
      try {
        const [srcs, presetList, lib, q, snap] = await Promise.all([
          discoverService.getSources(isServerConnected),
          discoverService.getSourcePresets(),
          libraryService.getLibrary(isServerConnected),
          queueService.getQueue(isServerConnected),
          storageService.getSnapshot(isServerConnected),
        ]);
        if (cancelled) return;
        sourcesRef.current = srcs;
        setSources(srcs);
        setPresets(presetList);

        // Auto-scan persistent Documents/Nocturne folder on Tauri native startup to relink downloads after reinstall
        const folderScan = await relinkDeviceFolderFiles(lib).catch(() => ({
          updatedLibrary: lib,
          relinkedCount: 0,
          importedCount: 0,
        }));
        const hydratedLib = folderScan.updatedLibrary;
        setLibrary(hydratedLib);
        const ser = await libraryService.getSeries(hydratedLib);
        if (!cancelled) setSeries(ser);
        setQueue(q);
        setStorageSnapshot(snap);

        const firstLocalAudio = hydratedLib.find(
          (b) =>
            b.kind === 'audiobook' &&
            (b.cachedLocally || b.location === 'local' || b.location === 'stream' || b.storageMode === 'stream')
        );
        const firstAnyAudio = hydratedLib.find((b) => b.kind === 'audiobook');
        setAudioPlayer((p) => ({
          ...p,
          activeBookId: p.activeBookId ?? firstLocalAudio?.id ?? firstAnyAudio?.id ?? null,
        }));

        if (ecosystemState !== 'standalone') {
          void syncCloudStateFromSupabase();
        }

        // Release initial loading gate before streaming live catalog sources
        if (!cancelled) setIsLoadingData(false);

        const initController = new AbortController();
        searchAbortRef.current?.abort();
        searchAbortRef.current = initController;
        const initReqId = ++searchRequestIdRef.current;
        if (!cancelled) setIsSearching(true);

        const catResult = await discoverService.searchCatalog('', {
          isServerConnected,
          enabledSources: srcs,
          page: 1,
          kindFilter: activeKindFilterRef.current,
          signal: initController.signal,
          onProgress: (partial) => {
            if (cancelled || initReqId !== searchRequestIdRef.current) return;
            setCatalog(partial.items);
            setSearchStatuses(partial.sourceStatuses);
            setSearchHasMore(partial.hasMore);
            setPendingSourcesCount(partial.pendingSources ?? 0);
            setSearchPage(1);
          },
        });
        if (!cancelled && initReqId === searchRequestIdRef.current) {
          setCatalog(catResult.items);
          setSearchStatuses(catResult.sourceStatuses);
          setSearchHasMore(catResult.hasMore);
          setPendingSourcesCount(0);
          setSearchPage(1);
          setIsSearching(false);
        }
      } finally {
        if (!cancelled) setIsLoadingData(false);
      }
    }
    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [ecosystemState, syncCloudStateFromSupabase]);

  useEffect(() => {
    sourcesRef.current = sources;
  }, [sources]);

  // Persist local library & local queue changes so standalone users keep data across reloads
  useEffect(() => {
    if (isLoadingData) return;
    libraryService.saveLocalLibrary(library);
  }, [library, isLoadingData]);

  // Background cover enrichment: populate missing Library covers from our Search Metadata Catalog
  const coverEnrichedIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (isLoadingData || library.length === 0) return;
    const missing = library.filter(
      (b) => !b.coverImageUrl && b.title && !coverEnrichedIdsRef.current.has(b.id)
    );
    if (missing.length === 0) return;
    let cancelled = false;
    const batch = missing.slice(0, 6);
    for (const b of batch) coverEnrichedIdsRef.current.add(b.id);
    void (async () => {
      for (const b of batch) {
        if (cancelled) return;
        const found = await lookupFallbackCover(b.title, b.author, b.kind).catch(() => null);
        if (cancelled || !found) continue;
        let updatedBook: LibraryBook | null = null;
        setLibrary((prev) =>
          prev.map((item) => {
            if (item.id !== b.id || item.coverImageUrl) return item;
            updatedBook = { ...item, coverImageUrl: found, updatedAt: Date.now() };
            return updatedBook;
          })
        );
        if (updatedBook && ecosystemState !== 'standalone') {
          void upsertNocturneLibraryItem(libraryBookToCloudInput(updatedBook)).catch(() => {});
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [library, isLoadingData, ecosystemState]);

  useEffect(() => {
    if (isLoadingData) return;
    queueService.saveLocalQueue(queue);
  }, [queue, isLoadingData]);

  // Persist reading & listening usage stats locally
  useEffect(() => {
    saveUsageStats(usageStats);
  }, [usageStats]);

  // Persist user preferences, session, highlights, bookmarks
  useEffect(() => {
    try {
      const payload: PersistedPreferences = {
        connectionMode,
        session,
        settings,
        highlights,
        bookmarks,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }, [connectionMode, session, settings, highlights, bookmarks]);

  const refreshLibraryFromServer = useCallback(async () => {
    const isServerConnected = ecosystemState === 'server_connected';
    const refreshed = await libraryService.getLibrary(isServerConnected);
    setLibrary(refreshed);
    setSeries(await libraryService.getSeries(refreshed));
  }, [ecosystemState]);

  // Auto-enable "Prefer Server Downloaders" and seed Home Server configured IDs when session updates
  useEffect(() => {
    if (!session?.services) return;
    const onlineIds = session.services
      .filter((s) => s.status === 'online')
      .map((s) => s.id.toLowerCase());
    seedConfiguredHomeServerServiceIds(onlineIds);
    const homeIds = new Set(onlineIds);
    setServerServices((prev) => {
      const next = syncAutoPreferServerDownloaders(prev, homeIds);
      if (next !== prev) {
        saveServerServicesState(next);
      }
      return next;
    });
  }, [session]);

  const handleUpdateServerService = useCallback(
    (id: SelfHostedServiceId, patch: Partial<ServerServiceConfig>) => {
      setServerServices((prev) => {
        const updated: ServerServicesState = {
          ...prev,
          services: {
            ...prev.services,
            [id]: {
              ...prev.services[id],
              ...patch,
            },
          },
        };
        const synced = syncAutoPreferServerDownloaders(
          updated,
          getConfiguredHomeServerServiceIds()
        );
        saveServerServicesState(synced);
        return synced;
      });
    },
    []
  );

  const handleTogglePreferServerDownloaders = useCallback((enabled: boolean) => {
    setServerServices((prev) => {
      const next: ServerServicesState = {
        ...prev,
        preferServerDownloaders: enabled,
        preferServerDownloadersUserOverride: !enabled,
      };
      saveServerServicesState(next);
      return next;
    });
  }, []);

  const handleTestServerService = useCallback(
    async (id: SelfHostedServiceId) => {
      const current = serverServices.services[id];
      const homeIds = session?.services
        ? new Set(
            session.services.filter((s) => s.status === 'online').map((s) => s.id.toLowerCase())
          )
        : getConfiguredHomeServerServiceIds();

      const result = await testServerServiceConnection(current, {
        homeServerProxy:
          homeIds?.has(id)
            ? async (svcId, path, init) =>
                companionProxy(svcId, {
                  method: init?.method ?? 'GET',
                  path,
                  body: init?.body,
                })
            : undefined,
      });

      setServerServices((prev) => {
        const updated: ServerServicesState = {
          ...prev,
          services: {
            ...prev.services,
            [id]: {
              ...prev.services[id],
              enabled:
                result.status === 'connected' && Boolean(prev.services[id].url.trim())
                  ? true
                  : prev.services[id].enabled,
              status: result.status,
              latencyMs: result.latencyMs || undefined,
              lastError: result.error,
              lastStatusCode: result.statusCode,
              lastTargetUrl: result.targetUrl,
              lastTestedAt: Date.now(),
              viaHomeServer: !prev.services[id].url.trim() && Boolean(homeIds?.has(id)),
            },
          },
        };
        const synced = syncAutoPreferServerDownloaders(updated, homeIds);
        saveServerServicesState(synced);
        return synced;
      });

      const label = id.charAt(0).toUpperCase() + id.slice(1);
      if (result.status === 'connected') {
        pushToast({
          message: `${label} Connected`,
          detail: result.latencyMs ? `Responded in ${result.latencyMs}ms` : 'Connection verified',
          tone: 'emerald',
        });
        if (id === 'kavita' || id === 'audiobookshelf') {
          void refreshLibraryFromServer();
        }
        if (id === 'prowlarr' || id === 'readarr') {
          void discoverService
            .getSources(ecosystemState === 'server_connected')
            .then((refreshedSources) => {
              sourcesRef.current = refreshedSources;
              setSources(refreshedSources);
            });
        }
        if (id === 'qbittorrent') {
          void queueService
            .getQueue(ecosystemState === 'server_connected')
            .then((refreshedQueue) => setQueue(refreshedQueue));
        }
        discoverService.clearSearchCache();
      } else if (result.status === 'unreachable') {
        pushToast({
          message: `${label} Unreachable`,
          detail: result.error || 'Check the URL and API key.',
          tone: 'amber',
        });
      }
    },
    [serverServices, session, pushToast, refreshLibraryFromServer]
  );

  // Sync Dark / Light / System appearance class on <html>
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const shouldBeDark =
        settings.appearance === 'dark' ||
        (settings.appearance === 'system' && prefersDark);
      root.classList.toggle('dark', shouldBeDark);
    };
    apply();
    if (settings.appearance === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
  }, [settings.appearance]);

  // Sync Text Size scale on root html font-size
  useEffect(() => {
    const sizeMap: Record<AppSettings['textSize'], string> = {
      system: '16px',
      small: '14.5px',
      default: '16px',
      large: '17.5px',
      xlarge: '19px',
    };
    document.documentElement.style.fontSize = sizeMap[settings.textSize] ?? '16px';
  }, [settings.textSize]);

  // Debounced cloud progress sync helper
  const scheduleProgressCloudSync = useCallback(
    (book: { id: string; kind: string; format: string }, progress: number, currentLocation?: string) => {
      if (ecosystemState === 'standalone') return;
      const existingTimer = progressSyncTimersRef.current.get(book.id);
      if (existingTimer) window.clearTimeout(existingTimer);
      const timer = window.setTimeout(() => {
        void upsertNocturneProgress({
          item_key: book.id,
          media_type: book.kind,
          format: book.format,
          percent_complete: progress,
          current_location: currentLocation ?? null,
        }).catch(() => {
          // Non-fatal; local progress is preserved
        });
        progressSyncTimersRef.current.delete(book.id);
      }, 600);
      progressSyncTimersRef.current.set(book.id, timer);
    },
    [ecosystemState]
  );

  const downloadAbortRef = useRef<Map<string, AbortController>>(new Map());
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const loadedAudioIdRef = useRef<string | null>(null);
  const lastAudioSyncRef = useRef<number>(0);

  // Live qBittorrent Server Queue Polling when connected to pos-agent OR direct qBittorrent URL
  useEffect(() => {
    const directQbit = hasDirectServiceConfig('qbittorrent', serverServices);
    if (ecosystemState !== 'server_connected' && !directQbit) return;
    const hasServerActivity =
      (activeTab === 'settings' && settingsSubTab === 'queue') ||
      queue.some((q) => q.origin === 'server' && q.status === 'downloading');
    if (!hasServerActivity) return;

    const interval = window.setInterval(() => {
      void queueService.getQueue(ecosystemState === 'server_connected').then((refreshed) => {
        setQueue((prev) => {
          const activeDevice = prev.filter((q) => q.origin === 'device');
          const serverItems = refreshed.filter((q) => q.origin === 'server');
          return [...activeDevice, ...serverItems];
        });
      });
    }, 4000);

    return () => window.clearInterval(interval);
  }, [ecosystemState, serverServices, activeTab, settingsSubTab, queue.length]);

  const audiobooks = useMemo(
    () =>
      library.filter(
        (b) => b.kind === 'audiobook' || b.format === 'M4B' || b.format === 'MP3'
      ),
    [library]
  );

  const readableBooks = useMemo(
    () =>
      library.filter(
        (b) => b.kind !== 'audiobook' && b.format !== 'M4B' && b.format !== 'MP3'
      ),
    [library]
  );

  const activeAudioTrack = useMemo(() => {
    if (ephemeralAudioBook && audioPlayer.activeBookId === ephemeralAudioBook.id) {
      return ephemeralAudioBook;
    }
    const visible =
      connectionMode === 'connected'
        ? audiobooks
        : audiobooks.filter(
            (b) =>
              b.cachedLocally ||
              b.location === 'local' ||
              b.location === 'stream' ||
              b.storageMode === 'stream' ||
              b.serviceSource === 'audiobookshelf'
          );
    return visible.find((b) => b.id === audioPlayer.activeBookId) ?? visible[0] ?? null;
  }, [audiobooks, audioPlayer.activeBookId, connectionMode, ephemeralAudioBook]);

  const activeAudioTrackRef = useRef<LibraryBook | null>(activeAudioTrack);
  activeAudioTrackRef.current = activeAudioTrack;

  // Real HTML5 <audio> + HLS.js Playback Engine
  useEffect(() => {
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.preload = 'metadata';
    }
    const audio = audioRef.current;

    if (!activeAudioTrack) {
      audio.pause();
      loadedAudioIdRef.current = null;
      return;
    }

    const chIdx = Math.max(0, (activeAudioTrack.currentChapter ?? 1) - 1);
    const trackLoadKey = `${activeAudioTrack.id}::${chIdx + 1}`;
    if (loadedAudioIdRef.current === trackLoadKey) {
      return;
    }

    let cancelled = false;
    let createdObjUrl: string | null = null;
    loadedAudioIdRef.current = trackLoadKey;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    void (async () => {
      const isUnplayablePageUrl = (u?: string | null) =>
        Boolean(u && (/archive\.org\/details\//i.test(u) || /librivox\.org\/rss\//i.test(u)));
      const chapterStreamUrl = activeAudioTrack.audioChapters?.[chIdx]?.streamUrl;
      let srcUrl: string | null =
        chapterStreamUrl ||
        (!isUnplayablePageUrl(activeAudioTrack.streamUrl) ? activeAudioTrack.streamUrl ?? null : null);

      // 1. Prefer local IndexedDB chapter blob (or Documents/Nocturne fallback for track 0)
      let vaultBlob = await getAudioChapterBlob(activeAudioTrack.id, chIdx);
      if (!vaultBlob && chIdx === 0 && activeAudioTrack.localFilePath) {
        vaultBlob = await readDeviceFileAsBlob(
          activeAudioTrack.localFilePath,
          activeAudioTrack.format
        );
      }
      if (vaultBlob) {
        createdObjUrl = URL.createObjectURL(vaultBlob);
        srcUrl = createdObjUrl;
      } else if (
        activeAudioTrack.audioRssUrl &&
        (!srcUrl || !activeAudioTrack.audioChapters?.length)
      ) {
        // 2. Direct zero-storage LibriVox RSS chapter stream
        const lv = await resolveLibriVoxTracks(activeAudioTrack.audioRssUrl);
        if (lv && !cancelled) {
          srcUrl = lv.tracks[chIdx]?.streamUrl || lv.firstUrl;
          const patchTrack = (b: LibraryBook): LibraryBook =>
            b.id === activeAudioTrack.id
              ? {
                  ...b,
                  streamUrl: srcUrl ?? b.streamUrl,
                  audioChapters: lv.tracks,
                  totalChapters: lv.tracks.length,
                }
              : b;
          setLibrary((prev) => prev.map(patchTrack));
          setEphemeralAudioBook((prev) => (prev ? patchTrack(prev) : null));
        }
      } else if (
        !srcUrl &&
        (activeAudioTrack.archiveIdentifier ||
          activeAudioTrack.sourceId === 'internet-archive-audio' ||
          activeAudioTrack.sourceId === 'librivox')
      ) {
        // 3. Direct zero-storage Internet Archive / LibriVox-IA audio chapter stream
        const adapterChapters = await fetchAdapterChapters(activeAudioTrack).catch(() => []);
        if (adapterChapters.length > 0 && !cancelled) {
          const mappedTracks = adapterChapters
            .filter((c) => Boolean(c.audioUrl || c.url))
            .map((c, idx) => ({
              id: c.id || `ia-ch-${idx + 1}`,
              title: c.title || `Chapter ${idx + 1}`,
              start: 0,
              end: 0,
              streamUrl: (c.audioUrl || c.url)!,
            }));
          if (mappedTracks.length > 0) {
            srcUrl = mappedTracks[chIdx]?.streamUrl || mappedTracks[0].streamUrl;
            const patchTrack = (b: LibraryBook): LibraryBook =>
              b.id === activeAudioTrack.id
                ? {
                    ...b,
                    streamUrl: srcUrl ?? b.streamUrl,
                    audioChapters: mappedTracks,
                    totalChapters: mappedTracks.length,
                  }
                : b;
            setLibrary((prev) => prev.map(patchTrack));
            setEphemeralAudioBook((prev) => (prev ? patchTrack(prev) : null));
          }
        }
        if (!srcUrl && activeAudioTrack.archiveIdentifier) {
          const archiveUrl = await resolveArchiveDownloadUrl(
            activeAudioTrack.archiveIdentifier,
            activeAudioTrack.format
          );
          if (archiveUrl && !cancelled) {
            srcUrl = archiveUrl;
          }
        }
      } else if (!srcUrl && activeAudioTrack.audiobookshelfItemId) {
        // 4. Fetch Audiobookshelf stream URL (with stream_token & HTTP Range seeking)
        const playback = await fetchAudiobookshelfPlayback(activeAudioTrack.audiobookshelfItemId);
        srcUrl = playback.streamUrl;
        if (!cancelled && (playback.chapters.length > 0 || playback.durationSeconds)) {
          const patchAbs = (b: LibraryBook): LibraryBook =>
            b.id === activeAudioTrack.id
              ? {
                  ...b,
                  streamUrl: srcUrl ?? b.streamUrl,
                  audioChapters: playback.chapters.length > 0 ? playback.chapters : b.audioChapters,
                  totalChapters: playback.chapters.length > 0 ? playback.chapters.length : b.totalChapters,
                  durationSeconds: playback.durationSeconds ?? b.durationSeconds,
                }
              : b;
          setLibrary((prev) => prev.map(patchAbs));
          setEphemeralAudioBook((prev) => (prev ? patchAbs(prev) : null));
        }
      }

      if (cancelled || !srcUrl) {
        if (!cancelled && audioPlayerRef.current.isPlaying) {
          setAudioPlayer((p) => ({ ...p, isPlaying: false }));
          pushToast({
            message: 'Audio stream unavailable',
            detail: 'Could not resolve a playable audio track for this title.',
            tone: 'amber',
          });
        }
        return;
      }

      if (srcUrl.includes('.m3u8') && Hls.isSupported()) {
        const hls = new Hls();
        hlsRef.current = hls;
        hls.loadSource(srcUrl);
        hls.attachMedia(audio);
      } else {
        audio.src = srcUrl;
      }

      const startSec = activeAudioTrack.currentSeconds ?? 0;
      const onLoadedMeta = () => {
        if (startSec > 0 && Number.isFinite(audio.duration) && startSec < audio.duration) {
          audio.currentTime = startSec;
        }
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          const dur = Math.round(audio.duration);
          setAudioLiveDurationSec(dur);
          setLibrary((prev) =>
            prev.map((b) =>
              b.id === activeAudioTrack.id && !b.durationSeconds
                ? { ...b, durationSeconds: dur }
                : b
            )
          );
        }
        audio.playbackRate = audioPlayerRef.current.playbackRate;
        if (audioPlayerRef.current.isPlaying) {
          void audio.play().catch(() => {});
        }
      };
      audio.addEventListener('loadedmetadata', onLoadedMeta, { once: true });
    })();

    return () => {
      cancelled = true;
      if (createdObjUrl) {
        URL.revokeObjectURL(createdObjUrl);
      }
    };
  }, [activeAudioTrack?.id, activeAudioTrack?.currentChapter]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync play/pause & playbackRate with real <audio>
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = audioPlayer.playbackRate;
    if (audioPlayer.isPlaying) {
      if (audio.src || hlsRef.current) {
        void audio.play().catch(() => {
          setAudioPlayer((p) => ({ ...p, isPlaying: false }));
        });
      }
    } else {
      audio.pause();
    }
  }, [audioPlayer.isPlaying, audioPlayer.playbackRate]);

  // Listen to <audio> timeupdate, durationchange & ended events (Audible-style chapter transitions)
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onDurationChange = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setAudioLiveDurationSec(Math.round(audio.duration));
      }
    };

    const onTimeUpdate = () => {
      const bookId = audioPlayerRef.current.activeBookId;
      if (!bookId) return;
      const rawCur = audio.currentTime;
      const cur = Math.floor(rawCur);
      const dur =
        Number.isFinite(audio.duration) && audio.duration > 0 ? Math.floor(audio.duration) : 0;
      if (dur > 0) {
        setAudioLiveDurationSec(dur);
      }

      const currentTrack = activeAudioTrackRef.current;
      if (
        currentTrack &&
        currentTrack.id === bookId &&
        hasCrossedSingleFileChapterBoundary(currentTrack, rawCur, dur)
      ) {
        const transition = advanceAudioChapterTransition(currentTrack, {
          sleepTimerEndOfChapter: audioPlayerRef.current.sleepTimerEndOfChapter,
          liveAudioDurationSec: dur,
        });
        const applyTransition = (b: LibraryBook) =>
          b.id === bookId ? transition.updatedBook : b;
        setLibrary((prev) => prev.map(applyTransition));
        setEphemeralAudioBook((prev) => (prev ? applyTransition(prev) : null));
        scheduleProgressCloudSync(
          transition.updatedBook,
          transition.updatedBook.progress,
          String(transition.updatedBook.currentSeconds ?? 0)
        );
        setUsageStats((prev) =>
          recordListeningActivity(prev, transition.updatedBook, 0, {
            chapterCompleted: true,
            bookCompleted: transition.reachedBookEnd,
          })
        );

        if (transition.pausedForSleepTimer || transition.reachedBookEnd) {
          audio.pause();
          if (transition.nextRawAudioTime !== undefined && !transition.reachedBookEnd) {
            audio.currentTime = transition.nextRawAudioTime;
          }
          setAudioPlayer((p) => ({
            ...p,
            isPlaying: false,
            sleepTimerEndOfChapter: false,
          }));
        }
        return;
      }

      const updateBookTick = (b: LibraryBook): LibraryBook => {
        if (b.id !== bookId) return b;
        const candidate: LibraryBook = { ...b, currentSeconds: cur };
        const metrics = computeChapterPlaybackMetrics(candidate, dur);
        const segments = getAudioChapters(candidate, dur);
        const activeSeg = segments[metrics.chapterIndex];
        const nextChapterProgress = activeSeg
          ? updateAudioChapterProgressMap(
              b.chapterProgress,
              activeSeg,
              metrics.chapterProgressPct,
              false
            )
          : b.chapterProgress;

        const now = Date.now();
        if (now - lastAudioSyncRef.current > 10000) {
          lastAudioSyncRef.current = now;
          scheduleProgressCloudSync(b, metrics.bookProgressPct, String(cur));
        }

        return {
          ...b,
          currentSeconds: cur,
          currentChapter: metrics.chapterNumber,
          durationSeconds: b.durationSeconds || (metrics.mode === 'single-file' && dur ? dur : b.durationSeconds),
          progress: metrics.bookProgressPct,
          statusLabel:
            metrics.bookProgressPct >= 100
              ? '100% DONE'
              : `${metrics.bookProgressPct}% LISTENED`,
          chapterProgress: nextChapterProgress,
          lastReadChapterId: activeSeg?.id ?? b.lastReadChapterId,
          lastReadChapterTitle: activeSeg?.title ?? b.lastReadChapterTitle,
        };
      };

      setLibrary((prev) => prev.map(updateBookTick));
      setEphemeralAudioBook((prev) => (prev ? updateBookTick(prev) : null));
    };

    const onEnded = () => {
      const bookId = audioPlayerRef.current.activeBookId;
      const currentTrack = activeAudioTrackRef.current;
      if (!bookId || !currentTrack || currentTrack.id !== bookId) {
        setAudioPlayer((p) => ({ ...p, isPlaying: false }));
        return;
      }

      const dur =
        Number.isFinite(audio.duration) && audio.duration > 0 ? Math.floor(audio.duration) : 0;
      const transition = advanceAudioChapterTransition(currentTrack, {
        sleepTimerEndOfChapter: audioPlayerRef.current.sleepTimerEndOfChapter,
        liveAudioDurationSec: dur,
      });

      const applyTransition = (b: LibraryBook) =>
        b.id === bookId ? transition.updatedBook : b;
      setLibrary((prev) => prev.map(applyTransition));
      setEphemeralAudioBook((prev) => (prev ? applyTransition(prev) : null));
      scheduleProgressCloudSync(
        transition.updatedBook,
        transition.updatedBook.progress,
        String(transition.updatedBook.currentSeconds ?? 0)
      );
      setUsageStats((prev) =>
        recordListeningActivity(prev, transition.updatedBook, 0, {
          chapterCompleted: true,
          bookCompleted: transition.reachedBookEnd,
        })
      );

      if (transition.reachedBookEnd || transition.pausedForSleepTimer) {
        setAudioPlayer((p) => ({
          ...p,
          isPlaying: false,
          sleepTimerEndOfChapter: false,
        }));
        return;
      }

      if (transition.nextStreamUrl) {
        const nextChNum = transition.updatedBook.currentChapter ?? 1;
        loadedAudioIdRef.current = `${bookId}::${nextChNum}`;
        setAudioLiveDurationSec(undefined);
        void getAudioChapterBlob(bookId, Math.max(0, nextChNum - 1)).then((nextBlob) => {
          if (audioPlayerRef.current.activeBookId !== bookId) return;
          audio.src = nextBlob ? URL.createObjectURL(nextBlob) : transition.nextStreamUrl!;
          audio.currentTime = 0;
          audio.playbackRate = audioPlayerRef.current.playbackRate;
          void audio.play().catch(() => {
            setAudioPlayer((p) => ({ ...p, isPlaying: false }));
          });
        });
      } else {
        setAudioPlayer((p) => ({ ...p, isPlaying: false }));
      }
    };

    const onError = () => {
      if (audioPlayerRef.current.isPlaying) {
        setAudioPlayer((p) => ({ ...p, isPlaying: false }));
        pushToast({
          message: 'Audio playback failed',
          detail: 'Unable to load audio stream.',
          tone: 'amber',
        });
      }
    };

    audio.addEventListener('durationchange', onDurationChange);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);
    return () => {
      audio.removeEventListener('durationchange', onDurationChange);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, [audioPlayer.activeBookId, scheduleProgressCloudSync, pushToast]);

  // Lightweight active listening time tracker while audio plays
  useEffect(() => {
    if (!audioPlayer.isPlaying || !activeAudioTrack) return;
    let lastTick = Date.now();
    const flush = () => {
      const track = activeAudioTrackRef.current;
      const now = Date.now();
      const deltaSec = Math.floor((now - lastTick) / 1000);
      lastTick = now;
      if (track && deltaSec > 0) {
        setUsageStats((prev) => recordListeningActivity(prev, track, deltaSec));
      }
    };
    const interval = window.setInterval(flush, 10000);
    return () => {
      window.clearInterval(interval);
      flush();
    };
  }, [audioPlayer.isPlaying, activeAudioTrack?.id]);

  // Sleep Timer Countdown Engine (pauses real audio when timer expires)
  useEffect(() => {
    if (!audioPlayer.isPlaying || audioPlayer.sleepTimerRemainingSec === null) return;
    const interval = window.setInterval(() => {
      setAudioPlayer((prev) => {
        if (prev.sleepTimerRemainingSec === null) return prev;
        const nextRem = prev.sleepTimerRemainingSec - 1;
        if (nextRem <= 0) {
          audioRef.current?.pause();
          return {
            ...prev,
            isPlaying: false,
            sleepTimerMinutes: null,
            sleepTimerRemainingSec: null,
          };
        }
        return { ...prev, sleepTimerRemainingSec: nextRem };
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [audioPlayer.isPlaying, audioPlayer.sleepTimerRemainingSec !== null]);

  const activeQueueCount = useMemo(
    () =>
      queue.filter(
        (q) =>
          (connectionMode === 'connected' || q.origin === 'device') &&
          (q.status === 'downloading' || q.status === 'queued' || q.status === 'paused')
      ).length,
    [queue, connectionMode]
  );

  const activeReaderBook = useMemo(
    () =>
      library.find((b) => b.id === activeReaderBookId) ??
      (ephemeralReaderBook && ephemeralReaderBook.id === activeReaderBookId
        ? ephemeralReaderBook
        : null),
    [library, activeReaderBookId, ephemeralReaderBook]
  );

  // Live Smart Search handler (Progressive streaming + abort cancellation + category pruning)
  const executeCatalogSearch = useCallback(
    async (
      query: string,
      opts?: {
        page?: number;
        append?: boolean;
        sourcesOverride?: SearchSource[];
        kindFilter?: DiscoverFilter;
        browseBySourceId?: string;
        bypassCache?: boolean;
      }
    ) => {
      const page = opts?.page ?? 1;
      const append = opts?.append ?? false;
      const kindFilter = opts?.kindFilter ?? activeKindFilterRef.current;
      const browseBySourceId =
        opts && 'browseBySourceId' in opts
          ? opts.browseBySourceId
          : activeBrowseSourceRef.current;
      activeKindFilterRef.current = kindFilter;
      activeBrowseSourceRef.current = browseBySourceId;

      // Abort any previous in-flight search immediately
      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;

      const reqId = ++searchRequestIdRef.current;
      activeSearchQueryRef.current = query;

      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsSearching(true);
      }

      try {
        const result = await discoverService.searchCatalog(query, {
          isServerConnected: ecosystemState === 'server_connected',
          enabledSources: opts?.sourcesOverride ?? sourcesRef.current,
          page,
          kindFilter,
          browseBySourceId,
          signal: controller.signal,
          bypassCache: opts?.bypassCache,
          onProgress: (partial) => {
            if (reqId !== searchRequestIdRef.current || controller.signal.aborted) return;
            setSearchStatuses(partial.sourceStatuses);
            setSearchHasMore(partial.hasMore);
            setPendingSourcesCount(partial.pendingSources ?? 0);
            setSearchPage(page);
            if (!append) {
              setCatalog(partial.items);
            }
          },
        });
        if (reqId !== searchRequestIdRef.current || controller.signal.aborted) return;

        setSearchStatuses(result.sourceStatuses);
        setSearchHasMore(result.hasMore);
        setPendingSourcesCount(0);
        setSearchPage(page);

        if (append) {
          setCatalog((prev) => {
            const seen = new Set(prev.map((item) => item.id));
            const additions = result.items.filter((item) => !seen.has(item.id));
            return [...prev, ...additions];
          });
        } else {
          setCatalog(result.items);
        }

        // Update per-source live latency & health passively
        if (result.sourceStatuses.length > 0) {
          const statusById = new Map(result.sourceStatuses.map((s) => [s.sourceId, s]));
          setSources((prev) =>
            prev.map((s) => {
              const st = statusById.get(s.id);
              if (!st || st.status === 'searching') return s;
              return {
                ...s,
                status: st.status === 'error' ? 'error' : 'online',
                latencyMs: st.latencyMs || s.latencyMs,
              };
            })
          );
        }
      } finally {
        if (reqId === searchRequestIdRef.current) {
          setIsSearching(false);
          setIsLoadingMore(false);
          setPendingSourcesCount(0);
        }
      }
    },
    [ecosystemState]
  );

  const handleSearchCatalog = useCallback(
    (
      query: string,
      kindFilter?: DiscoverFilter,
      bypassCache = false,
      browseBySourceId?: string
    ) => {
      void executeCatalogSearch(query, {
        page: 1,
        append: false,
        kindFilter,
        browseBySourceId,
        bypassCache,
      });
    },
    [executeCatalogSearch]
  );

  const handleLoadMoreCatalog = useCallback(() => {
    if (isLoadingMore || isSearching || !searchHasMore) return;
    void executeCatalogSearch(activeSearchQueryRef.current, {
      page: searchPage + 1,
      append: true,
    });
  }, [executeCatalogSearch, isLoadingMore, isSearching, searchHasMore, searchPage]);

  // Unified Power of Simple Auth Handlers
  const handleSignInCredentials = async (payload: {
    serverUrl?: string;
    username: string;
    password: string;
  }) => {
    const res = await authService.signInWithCredentials(payload);
    setEcosystemState(res.details.state);
    setAccountEmail(res.details.session?.user?.email ?? payload.username);
    setSession(res.session);

    if (res.claimStatus && !res.claimStatus.claimed && payload.serverUrl) {
      setUnclaimedServer({ url: payload.serverUrl, status: res.claimStatus });
      pushToast({
        message: 'Signed in · Unclaimed Home Server',
        detail: `${res.claimStatus.server_name || payload.serverUrl} needs to be claimed.`,
        tone: 'amber',
      });
      return;
    }

    setUnclaimedServer(null);
  };

  const handleSignUpCredentials = async (payload: {
    serverUrl?: string;
    username: string;
    password: string;
  }) => {
    const res = await authService.signUpWithCredentials(payload);
    if (res.needsEmailConfirmation) {
      pushToast({
        message: 'Account created — check your email',
        detail: 'Confirm your email address, then sign in.',
        tone: 'cyan',
      });
      return;
    }
    setEcosystemState(res.details.state);
    setAccountEmail(res.details.session?.user?.email ?? payload.username);
    setSession(res.session);
  };

  const handleSignInQr = async (qrPayloadOrCode: string) => {
    const res = await authService.signInWithQr(qrPayloadOrCode);
    setEcosystemState(res.details.state);
    setAccountEmail(res.details.session?.user?.email ?? null);
    setSession(res.session);
    setUnclaimedServer(null);
  };

  const handleCreateQrSession = async () => {
    return authService.createQrSignIn();
  };

  const handleLinkServer = async (serverUrl: string) => {
    const res = await authService.linkServer(serverUrl);
    if (res.claimStatus && !res.claimStatus.claimed) {
      setUnclaimedServer({ url: serverUrl, status: res.claimStatus });
      pushToast({
        message: 'Home Server is unclaimed',
        detail: 'Claim it below to bind it to your Power of Simple account.',
        tone: 'amber',
      });
      return;
    }
    setUnclaimedServer(null);
    setEcosystemState(res.details.state);
    setSession(res.session);
    if (!res.session) {
      pushToast({
        message: 'Server unreachable',
        detail: 'Cloud sync remains active.',
        tone: 'amber',
      });
    }
  };

  const handleClaimServer = async (serverUrl: string) => {
    const claimRes = await authService.claimServer(serverUrl);
    if (!claimRes.ok) {
      throw new Error(claimRes.error || 'Failed to claim Home Server.');
    }
    setUnclaimedServer(null);
    await handleLinkServer(serverUrl);
  };

  const handleSwitchToStandalone = async () => {
    await authService.disconnect();
    setEcosystemState('standalone');
    setAccountEmail(null);
    setSession(null);
    setUnclaimedServer(null);
  };

  const handleTestConnection = async () => {
    if (!session) return;
    const res = await authService.testConnection(session);
    if (res.ok) {
      setSession((prev) => (prev ? { ...prev, latencyMs: res.latencyMs } : prev));
    } else {
      setEcosystemState('cloud_synced');
      pushToast({
        message: 'Server unreachable',
        detail: 'Fell back to Cloud Synced mode until Home Server is reachable.',
        tone: 'amber',
      });
    }
  };

  const handleUpdateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      setSettings((prev) => ({ ...prev, ...patch }));
      if (patch.appearance !== undefined || patch.textSize !== undefined) {
        void syncPreferences({
          ...(patch.appearance !== undefined ? { theme_preference: patch.appearance } : {}),
          ...(patch.textSize !== undefined ? { text_size: patch.textSize } : {}),
        }).catch(() => {
          // Best-effort profile sync
        });
      }
    },
    []
  );

  // Discover / Queue / Library Handlers
  const handleToggleSource = (sourceId: string) => {
    const next = sourcesRef.current.map((s) =>
      s.id === sourceId ? { ...s, enabled: !s.enabled } : s
    );
    sourcesRef.current = next;
    setSources(next);
    discoverService.saveSources(next);
    void executeCatalogSearch(activeSearchQueryRef.current, {
      page: 1,
      append: false,
      sourcesOverride: next,
    });
  };

  const handleSelectAllSourcesByTier = (
    tier: 'direct' | 'server',
    enableAll: boolean
  ) => {
    const next = sourcesRef.current.map((s) =>
      s.tier === tier ? { ...s, enabled: enableAll } : s
    );
    sourcesRef.current = next;
    setSources(next);
    discoverService.saveSources(next);
    void executeCatalogSearch(activeSearchQueryRef.current, {
      page: 1,
      append: false,
      sourcesOverride: next,
    });
  };

  const handleUpdateSmartRouting = (patch: Partial<SmartRoutingRules>) => {
    setSettings((prev) => ({
      ...prev,
      smartRouting: { ...prev.smartRouting, ...patch },
    }));
  };

  const handleMoveSourcePriority = (
    sourceId: string,
    direction: 'up' | 'down'
  ) => {
    setSources((prev) => {
      const target = prev.find((s) => s.id === sourceId);
      if (!target) return prev;
      const sameTier = prev
        .filter((s) => s.tier === target.tier)
        .sort((a, b) => a.priority - b.priority);
      const idx = sameTier.findIndex((s) => s.id === sourceId);
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (idx === -1 || swapIdx < 0 || swapIdx >= sameTier.length) return prev;

      const reordered = [...sameTier];
      [reordered[idx], reordered[swapIdx]] = [reordered[swapIdx], reordered[idx]];
      const priorityMap = new Map(reordered.map((s, i) => [s.id, i + 1]));

      const updated = prev.map((s) =>
        priorityMap.has(s.id) ? { ...s, priority: priorityMap.get(s.id)! } : s
      );
      discoverService.saveSources(updated);
      return updated;
    });
  };

  const handleTestSource = async (source: SearchSource) => {
    setSources((prev) =>
      prev.map((s) => (s.id === source.id ? { ...s, status: 'testing' } : s))
    );
    const res = await discoverService.testSource(source);
    setSources((prev) => {
      const next = prev.map((s) =>
        s.id === source.id
          ? { ...s, status: res.status, latencyMs: res.latencyMs }
          : s
      );
      discoverService.saveSources(next);
      return next;
    });
  };

  const handleAddSource = async (input: CreateSourceInput) => {
    const nextPriority =
      sourcesRef.current.filter((s) => s.tier === input.tier).length + 1;
    const created = await discoverService.createSource(input, nextPriority);
    const testingSource: SearchSource = { ...created, status: 'testing' };
    const withNew = [...sourcesRef.current.filter((s) => s.id !== created.id), testingSource];
    sourcesRef.current = withNew;
    setSources(withNew);

    const probe = await discoverService.testSource(created);
    const verified: SearchSource = {
      ...created,
      status: probe.status,
      latencyMs: probe.latencyMs,
    };
    const finalSources = sourcesRef.current.map((s) => (s.id === created.id ? verified : s));
    sourcesRef.current = finalSources;
    setSources(finalSources);
    discoverService.saveSources(finalSources);

    void executeCatalogSearch(activeSearchQueryRef.current, {
      page: 1,
      append: false,
      sourcesOverride: finalSources,
    });
  };

  const handleUpdateSource = async (updated: SearchSource) => {
    const saved = await discoverService.updateSource(updated);
    const next = sourcesRef.current.map((s) => (s.id === saved.id ? saved : s));
    sourcesRef.current = next;
    setSources(next);
    void executeCatalogSearch(activeSearchQueryRef.current, {
      page: 1,
      append: false,
      sourcesOverride: next,
    });
  };

  const handleDeleteSource = async (sourceId: string) => {
    const target = sourcesRef.current.find((s) => s.id === sourceId);
    await discoverService.deleteSource(sourceId);
    const remaining = sourcesRef.current.filter((s) => s.id !== sourceId);
    let next = remaining;
    if (target) {
      const sameTier = remaining
        .filter((s) => s.tier === target.tier)
        .sort((a, b) => a.priority - b.priority);
      const priorityMap = new Map(sameTier.map((s, i) => [s.id, i + 1]));
      next = remaining.map((s) =>
        priorityMap.has(s.id) ? { ...s, priority: priorityMap.get(s.id)! } : s
      );
    }
    sourcesRef.current = next;
    setSources(next);
    discoverService.saveSources(next);
    void executeCatalogSearch(activeSearchQueryRef.current, {
      page: 1,
      append: false,
      sourcesOverride: next,
    });
  };

  const handleAddPreset = async (preset: SourcePreset) => {
    if (preset.isProwlarrBundle) {
      const bundleTargets = presets.filter(
        (p) => !p.isProwlarrBundle && p.tier === 'server'
      );
      const existingNames = new Set(sourcesRef.current.map((s) => s.name.toLowerCase()));
      const additions: SearchSource[] = [];
      let nextPrio = sourcesRef.current.filter((s) => s.tier === 'server').length + 1;

      for (const p of bundleTargets) {
        if (existingNames.has(p.name.toLowerCase())) continue;
        const created = await discoverService.createSource(
          {
            id: p.sourceId,
            name: p.name,
            subtitle: p.subtitle,
            url: p.url,
            searchUrlTemplate: p.searchUrlTemplate,
            tier: p.tier,
            protocol: p.protocol,
            mediaTypes: p.mediaTypes,
            vpnProtected: p.vpnProtected,
          },
          nextPrio++
        );
        additions.push(created);
      }

      if (additions.length > 0) {
        const next = [...sourcesRef.current, ...additions];
        sourcesRef.current = next;
        setSources(next);
        discoverService.saveSources(next);
      }
      return;
    }

    // 1-Tap Toggle if preset already exists in sources
    const existing = sourcesRef.current.find(
      (s) =>
        (preset.sourceId && s.id === preset.sourceId) ||
        s.name.toLowerCase() === preset.name.toLowerCase()
    );
    if (existing) {
      const nextEnabled = !existing.enabled;
      const toggledList = sourcesRef.current.map((s) =>
        s.id === existing.id
          ? { ...s, enabled: nextEnabled, status: nextEnabled ? ('testing' as const) : s.status }
          : s
      );
      sourcesRef.current = toggledList;
      setSources(toggledList);
      discoverService.saveSources(toggledList);

      if (!nextEnabled) {
        void executeCatalogSearch(activeSearchQueryRef.current, {
          page: 1,
          append: false,
          sourcesOverride: toggledList,
        });
        return;
      }

      const probe = await discoverService.testSource(existing);
      const verifiedList = sourcesRef.current.map((s) =>
        s.id === existing.id
          ? { ...s, enabled: true, status: probe.status, latencyMs: probe.latencyMs }
          : s
      );
      sourcesRef.current = verifiedList;
      setSources(verifiedList);
      discoverService.saveSources(verifiedList);
      void executeCatalogSearch(activeSearchQueryRef.current, {
        page: 1,
        append: false,
        sourcesOverride: verifiedList,
      });
      return;
    }

    // 1-Tap Add + Live Reachability Test + Immediate Discover Search inclusion
    const nextPriority =
      sourcesRef.current.filter((s) => s.tier === preset.tier).length + 1;
    const created = await discoverService.createSource(
      {
        id: preset.sourceId,
        name: preset.name,
        subtitle: preset.subtitle,
        url: preset.url,
        searchUrlTemplate: preset.searchUrlTemplate,
        tier: preset.tier,
        protocol: preset.protocol,
        mediaTypes: preset.mediaTypes,
        vpnProtected: preset.vpnProtected,
      },
      nextPriority
    );

    const pendingList = [
      ...sourcesRef.current.filter((s) => s.id !== created.id),
      { ...created, status: 'testing' as const },
    ];
    sourcesRef.current = pendingList;
    setSources(pendingList);

    const probe = await discoverService.testSource(created);
    const verifiedList = sourcesRef.current.map((s) =>
      s.id === created.id
        ? { ...s, status: probe.status, latencyMs: probe.latencyMs }
        : s
    );
    sourcesRef.current = verifiedList;
    setSources(verifiedList);
    discoverService.saveSources(verifiedList);

    void executeCatalogSearch(activeSearchQueryRef.current, {
      page: 1,
      append: false,
      sourcesOverride: verifiedList,
    });
  };

  const executeServerDownloadNow = useCallback(
    (
      item: DiscoverItem,
      release?: SourceReleaseOption,
      options?: {
        selectedChapters?: ServerChapterEntry[];
        libraryBookId?: string;
        backendId?: string;
        mangaId?: string;
        totalChapters?: number;
      }
    ) => {
      const selected = options?.selectedChapters ?? [];
      const selectedIds = selected
        .map((c) => c.suwayomiChapterId)
        .filter((id): id is number => typeof id === 'number' && Number.isFinite(id) && id > 0);
      const selectedChapterNumbers = selected
        .map((c) => c.chapterNumber)
        .filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0);
      const selectedItems =
        selected.length > 0 && selected.some((c) => c.discoverItem)
          ? selected
              .filter((c) => c.discoverItem)
              .map((c) => ({ item: c.discoverItem!, release: c.release ?? release }))
          : undefined;

      const initialLabel =
        release?.sourceId === 'shelfmark-server'
          ? 'Sending to Shelfmark...'
          : release?.sourceId === 'suwayomi-server'
            ? 'Sending to Suwayomi...'
            : release?.sourceId === 'readarr-server'
              ? 'Sending to Readarr...'
              : 'Sending to Server...';
      const batchSuffix =
        selected.length > 1
          ? ` (${selected.length} ${item.kind === 'series' ? 'volumes' : 'chapters'})`
          : '';
      const serverQueueItem: QueueItem = {
        ...queueService.buildQueueItem(item, 'server', false, release),
        title: `${item.title}${batchSuffix}`,
        status: 'queued',
        etaLabel: initialLabel,
      };
      setQueue((prev) => [serverQueueItem, ...prev]);

      void executeServerDownload(item, release, {
        selectedChapterIds: selectedIds.length > 0 ? selectedIds : undefined,
        selectedChapterNumbers: selectedChapterNumbers.length > 0 ? selectedChapterNumbers : undefined,
        selectedItems,
      })
        .then(async (res) => {
        if (res.ok) {
          const offloadedLabel = res.statusLabel || 'Queued on Server';
          setQueue((prev) =>
            prev.map((q) =>
              q.id === serverQueueItem.id
                ? { ...q, status: 'queued', etaLabel: offloadedLabel }
                : q
            )
          );

          // Persist server chapter request tracking so user can request more or the rest later
          const sentChapterIds =
            selected.length > 0 ? selected.map((c) => c.id) : [item.id];
          const totalCount =
            res.totalChapters ??
            options?.totalChapters ??
            Math.max(selected.length, 1);
          const resolvedBackend =
            options?.backendId ||
            res.serviceName?.toLowerCase() ||
            'server';
          const resolvedMangaId = res.mangaId ?? options?.mangaId;
          const record = recordServerChapterRequest({
            title: item.title,
            kind: item.kind,
            backendId: resolvedBackend,
            mangaId: resolvedMangaId,
            sentChapterIds,
            totalChapters: totalCount,
          });

          const normTarget = normalizeServerRequestTitle(item.title);
          setLibrary((prev) =>
            prev.map((b) => {
              const matches =
                (options?.libraryBookId && b.id === options.libraryBookId) ||
                normalizeServerRequestTitle(b.title) === normTarget;
              if (!matches) return b;
              const updated: LibraryBook = {
                ...b,
                serverRequestedChapterIds: record.sentChapterIds,
                serverRequestedCount: record.sentCount,
                serverTotalChapters: record.totalChapters,
                serverBackendId: record.backendId,
                ...(record.mangaId ? { serverMangaId: record.mangaId } : {}),
              };
              if (ecosystemState !== 'standalone') {
                void upsertNocturneLibraryItem(libraryBookToCloudInput(updated)).catch(() => {});
              }
              return updated;
            })
          );

          pushToast({
            message: offloadedLabel,
            detail: res.detail,
            tone: 'emerald',
            actionLabel: 'Refresh Library',
            onAction: () => {
              void refreshLibraryFromServer();
            },
          });
          // Refresh server queue if Power of Simple or direct qBittorrent is connected
          if (ecosystemState === 'server_connected' || hasDirectServiceConfig('qbittorrent')) {
            const refreshed = await queueService.getQueue(ecosystemState === 'server_connected');
            setQueue((prev) => {
              const localOnly = prev.filter((q) => q.origin === 'device');
              const existingOffloaded = prev.filter(
                (q) => q.id === serverQueueItem.id
              );
              const serverItems = refreshed.filter((q) => q.origin === 'server');
              return [...localOnly, ...existingOffloaded, ...serverItems];
            });
          }
          // Refresh Library in background so newly imported Kavita / Audiobookshelf items appear automatically
          window.setTimeout(() => {
            void refreshLibraryFromServer();
          }, 5000);
        } else {
          setQueue((prev) =>
            prev.map((q) =>
              q.id === serverQueueItem.id
                ? { ...q, status: 'paused', etaLabel: 'Failed', errorMessage: res.detail }
                : q
            )
          );
          pushToast({
            message: 'Server download failed',
            detail: res.detail,
            tone: 'amber',
          });
        }
      })
        .catch((err) => {
          const detail =
            err instanceof Error ? err.message : 'Unexpected error sending download to server.';
          setQueue((prev) =>
            prev.map((q) =>
              q.id === serverQueueItem.id
                ? { ...q, status: 'paused', etaLabel: 'Failed', errorMessage: detail }
                : q
            )
          );
          pushToast({
            message: 'Server download failed',
            detail,
            tone: 'amber',
          });
        });
    },
    [ecosystemState, pushToast, refreshLibraryFromServer]
  );

  const openServerSendPrompt = useCallback(
    (params: {
      item: DiscoverItem;
      release?: SourceReleaseOption;
      chapters?: ServerChapterEntry[];
      libraryBookId?: string;
      preferredBackendId?: string;
      mangaId?: string;
    }) => {
      const { item, release, libraryBookId } = params;
      const backend = resolveActiveDownloaderForMedia(
        serverServices,
        item.kind,
        params.preferredBackendId ?? release?.sourceId,
        getConfiguredHomeServerServiceIds()
      );
      const existingRecord = getServerChapterRequest(item.title, item.kind);
      const libMatch = libraryRef.current.find(
        (b) =>
          (libraryBookId && b.id === libraryBookId) ||
          normalizeServerRequestTitle(b.title) === normalizeServerRequestTitle(item.title)
      );
      const alreadySentIds = Array.from(
        new Set([
          ...(existingRecord?.sentChapterIds ?? []),
          ...(libMatch?.serverRequestedChapterIds ?? []),
        ])
      );
      const initialChapters: ServerChapterEntry[] =
        params.chapters && params.chapters.length > 0
          ? params.chapters
          : [
              {
                id: item.id,
                title: item.title,
                format: release?.format ?? item.format,
                sizeLabel: release?.sizeLabel ?? item.sizeLabel,
                durationLabel: item.durationLabel,
                discoverItem: item,
                release,
              },
            ];

      const shouldFetchSuwayomi =
        backend.id === 'suwayomi' &&
        initialChapters.length <= 1 &&
        !initialChapters[0]?.suwayomiChapterId;

      const knownMangaId =
        params.mangaId ??
        (release?.sourceId === 'suwayomi-server' ? release.foreignBookId : undefined) ??
        libMatch?.serverMangaId ??
        existingRecord?.mangaId;

      setServerPromptState({
        open: true,
        item,
        release,
        libraryBookId: libraryBookId ?? libMatch?.id,
        title: item.title,
        author: item.author,
        kind: item.kind,
        coverImageUrl: item.coverImageUrl,
        coverTheme: item.coverTheme,
        backendId: backend.id,
        backendName: backend.name,
        chapters: initialChapters,
        loadingChapters: shouldFetchSuwayomi,
        alreadySentIds,
        mangaId: knownMangaId,
      });

      if (shouldFetchSuwayomi) {
        void fetchSuwayomiChaptersForManga(knownMangaId, item.title).then((res) => {
          setServerPromptState((prev) => {
            if (!prev.open || prev.title !== item.title) return prev;
            if (!res.ok || res.chapters.length === 0) {
              return { ...prev, loadingChapters: false };
            }
            const mapped: ServerChapterEntry[] = res.chapters.map((ch, idx) => ({
              id: `suwayomi-ch-${ch.id}`,
              title: ch.title,
              chapterNumber: ch.chapterNumber ?? idx + 1,
              numberLabel:
                ch.chapterNumber !== undefined ? `Ch. ${ch.chapterNumber}` : `Ch. ${idx + 1}`,
              suwayomiChapterId: ch.id,
              alreadyOnServer: Boolean(ch.downloaded),
              format: 'CBZ',
            }));
            const downloadedIds = mapped.filter((m) => m.alreadyOnServer).map((m) => m.id);
            return {
              ...prev,
              loadingChapters: false,
              mangaId: res.mangaId ?? prev.mangaId,
              chapters: mapped,
              alreadySentIds: Array.from(new Set([...prev.alreadySentIds, ...downloadedIds])),
            };
          });
        });
      }
    },
    [serverServices]
  );

  const handleRequestSendLibraryBookToServer = useCallback(
    (book: LibraryBook, chapters?: ServerChapterEntry[]) => {
      const discoverProxy: DiscoverItem = {
        id: book.id,
        title: book.title,
        author: book.author,
        kind: book.kind,
        format: book.format,
        sizeLabel: book.sizeLabel,
        sizeMb: book.sizeMb,
        durationLabel: book.durationLabel,
        sourceId: book.sourceId || book.serviceSource || 'library',
        sourceName: book.primarySourceName || book.serviceSource || 'Library',
        sourceTier: 'server',
        sourcesCount: 1,
        seeds: 0,
        coverTheme: book.coverTheme,
        coverImageUrl: book.coverImageUrl,
        downloadUrl: book.streamUrl,
        mangadexMangaId: book.mangadexMangaId,
        synopsis: book.synopsis,
        year: book.year,
        releases: [],
        totalChapters: book.totalChapters,
        officialChapterCount: book.officialTotalChapters,
      };
      const fallbackChapters: ServerChapterEntry[] =
        chapters && chapters.length > 0
          ? chapters
          : book.audioChapters && book.audioChapters.length > 0
            ? book.audioChapters.map((ac, idx) => ({
                id: ac.id,
                title: ac.title || `Chapter ${idx + 1}`,
                chapterNumber: idx + 1,
                numberLabel: `Ch. ${idx + 1}`,
                format: book.format,
              }))
            : book.seriesChapters && book.seriesChapters.length > 0
              ? book.seriesChapters.map((sc, idx) => ({
                  id: sc.id,
                  title: sc.title || `Chapter ${sc.chapterNumber ?? idx + 1}`,
                  chapterNumber: sc.chapterNumber ?? idx + 1,
                  numberLabel: sc.numberLabel || `Ch. ${sc.chapterNumber ?? idx + 1}`,
                  format: sc.format ?? book.format,
                }))
              : [];

      openServerSendPrompt({
        item: discoverProxy,
        chapters: fallbackChapters,
        libraryBookId: book.id,
        preferredBackendId: book.serverBackendId,
        mangaId: book.serverMangaId,
      });
    },
    [openServerSendPrompt]
  );

  const handleDownloadDiscoverItem = (
    item: DiscoverItem,
    target: QueueOrigin,
    release?: SourceReleaseOption
  ) => {
    const sourceLabel = release?.sourceName ?? item.sourceName;
    const formatLabel = release?.format ?? item.format;

    if (target === 'server') {
      openServerSendPrompt({ item, release });
      return;
    }

    const newItem = queueService.buildQueueItem(item, 'device', false, release);
    setQueue((prev) => [newItem, ...prev]);

    const controller = new AbortController();
    downloadAbortRef.current.set(newItem.id, controller);

    void executeDirectDownload(item, release, {
      signal: controller.signal,
      onProgress: (progress, speedMbps, etaLabel) => {
        setQueue((prev) =>
          prev.map((q) =>
            q.id === newItem.id
              ? { ...q, status: 'downloading', progress, speedMbps, etaLabel }
              : q
          )
        );
      },
    })
      .then(async (savedBook) => {
        downloadAbortRef.current.delete(newItem.id);
        setQueue((prev) =>
          prev.map((q) =>
            q.id === newItem.id
              ? { ...q, status: 'completed', progress: 100, speedMbps: 0, etaLabel: 'Saved' }
              : q
          )
        );
        clearDeletedLibraryTombstone(savedBook);
        let finalSaved = savedBook;
        setLibrary((prev) => {
          const res = upsertLibraryBook(prev, savedBook);
          finalSaved = res.savedBook;
          return res.updatedLibrary;
        });
        if (ecosystemState !== 'standalone') {
          void upsertNocturneLibraryItem(libraryBookToCloudInput(finalSaved)).catch(() => {});
        }
        const snap = await storageService.getSnapshot(ecosystemState === 'server_connected');
        setStorageSnapshot(snap);
      })
      .catch((err) => {
        downloadAbortRef.current.delete(newItem.id);
        const aborted = err instanceof DOMException && err.name === 'AbortError';
        setQueue((prev) =>
          prev.map((q) =>
            q.id === newItem.id
              ? {
                  ...q,
                  status: 'paused',
                  speedMbps: 0,
                  etaLabel: aborted ? 'Paused' : 'Error',
                }
              : q
          )
        );
        if (!aborted) {
          pushToast({
            message: 'Download failed',
            detail: err instanceof Error ? err.message : 'Unable to fetch file.',
            tone: 'amber',
          });
        }
      });
  };

  const handleDownloadSeries = (
    entries: Array<{ item: DiscoverItem; release: SourceReleaseOption }>,
    target: QueueOrigin,
    seriesTitle: string
  ) => {
    if (target === 'server' && entries.length > 0) {
      const first = entries[0];
      const chapters: ServerChapterEntry[] = entries.map((e, idx) => ({
        id: e.item.id || `series-entry-${idx}`,
        title: e.item.title,
        chapterNumber: e.item.seriesNumber ?? idx + 1,
        numberLabel: e.item.seriesNumber ? `#${e.item.seriesNumber}` : `#${idx + 1}`,
        format: e.release?.format ?? e.item.format,
        sizeLabel: e.release?.sizeLabel ?? e.item.sizeLabel,
        durationLabel: e.item.durationLabel,
        discoverItem: e.item,
        release: e.release,
      }));
      openServerSendPrompt({
        item: { ...first.item, title: seriesTitle },
        release: first.release,
        chapters,
        preferredBackendId: first.release?.sourceId,
      });
      return;
    }

    const libraryTitles = new Set(
      library
        .filter((b) => connectionMode === 'connected' || b.cachedLocally)
        .map((b) => b.title.trim().toLowerCase())
    );
    const activeQueueTitles = new Set(
      queue
        .filter((q) => q.status !== 'completed')
        .map((q) => q.title.trim().toLowerCase())
    );

    const toQueue = entries.filter(({ item }) => {
      const key = item.title.trim().toLowerCase();
      return !libraryTitles.has(key) && !activeQueueTitles.has(key);
    });

    if (toQueue.length === 0) {
      return;
    }

    for (const entry of toQueue) {
      handleDownloadDiscoverItem(entry.item, target, entry.release);
    }
  };

  // Zero-storage immediate streaming ("Read Now" / "Listen Now") from Discover
  const handleStreamDiscoverItem = (
    item: DiscoverItem,
    release?: SourceReleaseOption
  ) => {
    const existing = library.find(
      (b) => b.id === item.id || b.id === `vault-${item.id}`
    );
    const streamBook = existing ?? createStreamLibraryBook(item, release);

    if (streamBook.kind === 'audiobook') {
      if (!existing) {
        setEphemeralAudioBook(streamBook);
      }
      loadedAudioIdRef.current = null;
      setAudioPlayer((p) => ({
        ...p,
        activeBookId: streamBook.id,
        isPlaying: true,
      }));
      return;
    }

    if (!existing) {
      setEphemeralReaderBook(streamBook);
    }
    setActiveReaderBookId(streamBook.id);
  };

  // Add lightweight Online (`storageMode: 'stream'`) item to Library/Audio without downloading media.
  // If the title already exists (even from another source), merge metadata/source info into the existing card.
  const handleAddToLibrary = (
    item: DiscoverItem,
    release?: SourceReleaseOption
  ) => {
    const streamBook = createStreamLibraryBook(item, release);
    clearDeletedLibraryTombstone(streamBook);
    let finalBook = streamBook;
    let wasMerged = false;
    setLibrary((prev) => {
      const res = upsertLibraryBook(prev, streamBook);
      finalBook = res.savedBook;
      wasMerged = res.merged;
      return res.updatedLibrary;
    });
    if (ecosystemState !== 'standalone') {
      void upsertNocturneLibraryItem(libraryBookToCloudInput(finalBook)).catch(() => {});
    }
    if (wasMerged) {
      pushToast({
        message: `Updated "${finalBook.title}" in Library`,
        detail: 'Linked source without creating a duplicate card.',
        tone: 'cyan',
      });
    }
  };

  // Add all items in a grouped series as lightweight Online (`storageMode: 'stream'`) entries
  const handleAddSeriesToLibrary = (
    entries: Array<{ item: DiscoverItem; release: SourceReleaseOption }>,
    _seriesTitle: string
  ) => {
    if (entries.length === 0) return;
    const savedForCloud: LibraryBook[] = [];
    setLibrary((prev) => {
      let current = prev;
      for (const entry of entries) {
        const candidate = createStreamLibraryBook(entry.item, entry.release);
        clearDeletedLibraryTombstone(candidate);
        const res = upsertLibraryBook(current, candidate);
        current = res.updatedLibrary;
        savedForCloud.push(res.savedBook);
      }
      return current;
    });
    if (ecosystemState !== 'standalone') {
      for (const b of dedupeLibraryBooks(savedForCloud)) {
        void upsertNocturneLibraryItem(libraryBookToCloudInput(b)).catch(() => {});
      }
    }
  };

  // Save a pre-built Smart Imported (or manually gap-filled) Online LibraryBook and show summary toast
  const handleAddSmartImportedBook = useCallback(
    (book: LibraryBook, summaryToast?: string) => {
      clearDeletedLibraryTombstone(book);
      let finalBook = book;
      setLibrary((prev) => {
        const res = upsertLibraryBook(prev, book);
        finalBook = res.savedBook;
        return res.updatedLibrary;
      });
      if (ecosystemState !== 'standalone') {
        void upsertNocturneLibraryItem(libraryBookToCloudInput(finalBook)).catch(() => {});
      }
      if (summaryToast) {
        pushToast({
          message: summaryToast,
          tone: 'emerald',
          actionLabel: 'Library',
          onAction: () => navigateTo('library'),
        });
      }
    },
    [ecosystemState, navigateTo, pushToast]
  );

  // One-Tap ⚡ Smart Import: resolves sources (reusing cached snapshot if available),
  // picks cleanest primary source via Smart Pick, auto-fills any missing chapters from
  // secondary sources, and saves the complete Online (0 MB) series to Library.
  const handleSmartImportSeries = useCallback(
    async (item: DiscoverItem, cachedSnapshot?: SourceResolutionSnapshot) => {
      const existing = libraryRef.current.find((b) =>
        areSameLibraryBook(b, {
          id: item.id,
          title: item.title,
          kind: item.kind,
          aliases: item.aliases,
          mangadexMangaId: item.mangadexMangaId,
        })
      );
      if (existing) {
        pushToast({
          message: `${item.title} is already in your Library`,
          tone: 'cyan',
          actionLabel: 'Open Library',
          onAction: () => navigateTo('library'),
        });
        return;
      }

      const isConn = connectionMode === 'connected';
      const snap =
        cachedSnapshot && cachedSnapshot.sources.length > 0
          ? cachedSnapshot
          : await resolveSourcesForItem(item, {
              sources: sourcesRef.current,
              isServerConnected: isConn,
              onUpdate: () => {},
            });

      if (!snap || snap.sources.length === 0) {
        pushToast({
          message: `No active sources found for ${item.title}`,
          detail: 'Try enabling more sources in Settings → Sources.',
          tone: 'amber',
        });
        return;
      }

      const smartResult = evaluateResolvedSources(snap.sources, {
        rules: settings.smartRouting,
        isConnected: isConn,
        itemKind: item.kind,
        item,
      });

      const primary = smartResult.winner ?? snap.sources[0];
      const primaryEval = smartResult.evaluationsBySourceId[primary.sourceId];
      const primaryChapters = sourceEntryToSeriesChapters(primary, {
        classifications: primaryEval?.itemClassifications,
        seriesTitle: item.title,
      });

      const missingReport = detectMissingChapters({
        primaryChapters,
        officialTotalChapters:
          smartResult.officialTargetCount ??
          item.officialChapterCount ??
          item.totalChapters,
        allResolvedSources: snap.sources,
        smartPickResult: smartResult,
      });

      let mergedChapters = primaryChapters;
      let addedBreakdownText = '';

      if (missingReport.missingCount > 0 && snap.sources.length > 1) {
        const completed = smartCompleteSeriesChapters({
          primaryChapters,
          primarySourceId: primary.sourceId,
          missingNumbers: missingReport.missingNumbers,
          secondarySources: snap.sources,
          smartPickResult: smartResult,
          item,
        });
        mergedChapters = completed.mergedChapters;
        if (completed.addedBySource.length > 0) {
          addedBreakdownText = completed.addedBySource
            .map((s) => `${s.count} from ${s.sourceName}`)
            .join(' + ');
        }
      }

      const targetCount =
        missingReport.targetTotalChapters > 0
          ? missingReport.targetTotalChapters
          : mergedChapters.length;

      const onlineBook = buildSmartImportedLibraryBook({
        item,
        primarySource: primary,
        mergedChapters,
        officialTotalChapters: targetCount,
      });

      const countSummary =
        targetCount > 0 ? `${mergedChapters.length}/${targetCount} ch` : `${mergedChapters.length} ch`;
      const sourceBreakdown = addedBreakdownText
        ? `${primaryChapters.length} from ${primary.sourceName} + ${addedBreakdownText}`
        : `${primaryChapters.length} from ${primary.sourceName}`;

      handleAddSmartImportedBook(
        onlineBook,
        `Imported ${item.title} (${countSummary}) — ${sourceBreakdown}`
      );
    },
    [connectionMode, handleAddSmartImportedBook, navigateTo, pushToast, settings.smartRouting]
  );

  // Selective Chapter Downloads: queues only the selected chapters into Settings -> Queue & localVault
  const handleDownloadChaptersForOffline = useCallback(
    (book: LibraryBook, chapters: SeriesChapterEntry[]) => {
      if (chapters.length === 0) return;

      // Ensure the book carries its chapter manifest so offline chapter state persists cleanly
      setLibrary((prev) =>
        prev.map((b) =>
          b.id === book.id && (!b.seriesChapters || b.seriesChapters.length === 0)
            ? { ...b, seriesChapters: chapters }
            : b
        )
      );

      for (const ch of chapters) {
        const qId = `q-ch-${book.id}-${ch.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const queueEntry: QueueItem = {
          id: qId,
          bookId: book.id,
          chapterId: ch.id,
          title: `${book.title} — ${ch.title}`,
          author: book.author,
          kind: book.kind,
          format: ch.format ?? book.format,
          sizeLabel: ch.sizeMb ? `${ch.sizeMb} MB` : 'Chapter',
          sizeMb: ch.sizeMb ?? 0,
          sourceName: ch.sourceName || book.primarySourceName || book.sourceId || 'Direct',
          origin: 'device',
          seeds: 0,
          status: 'downloading',
          progress: 5,
          speedMbps: 0,
          etaLabel: 'Starting...',
          coverTheme: book.coverTheme,
          coverImageUrl: book.coverImageUrl,
          sourceTier: 'direct',
        };

        setQueue((prev) => [queueEntry, ...prev]);

        const controller = new AbortController();
        downloadAbortRef.current.set(qId, controller);

        void downloadSeriesChapterToVault(book, ch, {
          signal: controller.signal,
          onProgress: ({ progress, speedMbps, etaLabel }) => {
            setQueue((prev) =>
              prev.map((q) =>
                q.id === qId
                  ? { ...q, status: 'downloading', progress, speedMbps, etaLabel }
                  : q
              )
            );
          },
        })
          .then(async (res) => {
            downloadAbortRef.current.delete(qId);
            setQueue((prev) =>
              prev.map((q) =>
                q.id === qId
                  ? { ...q, status: 'completed', progress: 100, speedMbps: 0, etaLabel: 'Saved' }
                  : q
              )
            );
            setLibrary((prev) =>
              prev.map((b) =>
                b.id === book.id
                  ? markChaptersDownloaded(b, [
                      { chapterId: res.chapterId, sizeBytes: res.sizeBytes },
                    ])
                  : b
              )
            );
            const snap = await storageService.getSnapshot(ecosystemState === 'server_connected');
            setStorageSnapshot(snap);
          })
          .catch((err) => {
            downloadAbortRef.current.delete(qId);
            setQueue((prev) =>
              prev.map((q) =>
                q.id === qId
                  ? {
                      ...q,
                      status: 'paused',
                      speedMbps: 0,
                      etaLabel: 'Error',
                      errorMessage: err instanceof Error ? err.message : 'Download failed',
                    }
                  : q
              )
            );
          });
      }

      pushToast({
        message: `Queued ${chapters.length} ${chapters.length === 1 ? 'chapter' : 'chapters'} for offline`,
        detail: book.title,
        tone: 'cyan',
        actionLabel: 'Queue',
        onAction: () => navigateTo('settings:queue'),
      });
    },
    [ecosystemState, navigateTo, pushToast]
  );

  // Remove offline copies for specific chapters while keeping them in Library as ☁️ Online
  const handleRemoveChaptersOffline = useCallback(
    (bookId: string, chapterIds: string[]) => {
      if (chapterIds.length === 0) return;
      void deleteChapterBlobs(bookId, chapterIds).then(async () => {
        const snap = await storageService.getSnapshot(ecosystemState === 'server_connected');
        setStorageSnapshot(snap);
      });
      setLibrary((prev) =>
        prev.map((b) => (b.id === bookId ? markChaptersRemovedOffline(b, chapterIds) : b))
      );
      pushToast({
        message: `Removed ${chapterIds.length} offline ${
          chapterIds.length === 1 ? 'chapter' : 'chapters'
        }`,
        detail: 'Kept in Library as ☁️ Online',
        tone: 'cyan',
      });
    },
    [ecosystemState, pushToast]
  );

  // Merge newly found missing chapters from secondary sources into an existing Library series
  const handleMergeMissingChaptersIntoLibrary = useCallback(
    (bookId: string, addedChapters: SeriesChapterEntry[], summaryText: string) => {
      if (addedChapters.length === 0) {
        pushToast({ message: summaryText || 'No additional missing chapters found.', tone: 'amber' });
        return;
      }
      setLibrary((prev) =>
        prev.map((b) => {
          if (b.id !== bookId) return b;
          const existing = b.seriesChapters ?? [];
          const existingIds = new Set(existing.map((c) => c.id));
          const uniqueAdditions = addedChapters.filter((c) => !existingIds.has(c.id));
          const merged = sortSeriesChaptersNaturally([...existing, ...uniqueAdditions]);
          const updated: LibraryBook = {
            ...b,
            seriesChapters: merged,
            totalChapters: Math.max(b.totalChapters ?? 0, merged.length),
            updatedAt: Date.now(),
          };
          if (ecosystemState !== 'standalone') {
            void upsertNocturneLibraryItem(libraryBookToCloudInput(updated)).catch(() => {});
          }
          return updated;
        })
      );
      pushToast({
        message: summaryText,
        tone: 'emerald',
      });
    },
    [ecosystemState, pushToast]
  );

  // Flip an ☁️ Online Library/Audio item to 📱 Offline by downloading it locally
  const handleDownloadForOffline = (book: LibraryBook) => {
    const rawUrl = book.sourceUrl || book.streamUrl;
    const cleanDownloadUrl =
      rawUrl && /archive\.org\/details\//i.test(rawUrl) ? undefined : rawUrl;
    const resolvedForeignId =
      book.archiveIdentifier ||
      book.mangadexMangaId ||
      book.id.replace(
        /^(?:vault-|stream-)?(?:ia-audio-|ia-text-|librivox-ia-|librivox-|gutenberg-|ol-|se-|ws-)?/,
        ''
      );
    const syntheticRelease: SourceReleaseOption = {
      id: `rel-offline-${book.id}`,
      sourceId: book.sourceId || book.serviceSource || 'direct',
      sourceName: book.sourceId || 'Direct',
      sourceTier: 'direct',
      format: book.format,
      sizeLabel: book.sizeLabel,
      sizeMb: book.sizeMb,
      durationLabel: book.durationLabel,
      isDirect: true,
      downloadUrl: cleanDownloadUrl,
      mangadexChapterId: book.mangadexChapterId,
      audioRssUrl: book.audioRssUrl,
      archiveIdentifier: book.archiveIdentifier,
    };
    const syntheticItem: DiscoverItem = {
      id: book.id,
      title: book.title,
      author: book.author,
      kind: book.kind,
      format: book.format,
      sizeLabel: book.sizeLabel,
      sizeMb: book.sizeMb,
      durationLabel: book.durationLabel,
      sourceId: syntheticRelease.sourceId,
      sourceName: syntheticRelease.sourceName,
      sourceTier: 'direct',
      sourcesCount: 1,
      seeds: 0,
      coverTheme: book.coverTheme,
      coverImageUrl: book.coverImageUrl,
      downloadUrl: cleanDownloadUrl,
      mangadexMangaId: book.mangadexMangaId,
      foreignBookId: resolvedForeignId,
      synopsis: book.synopsis,
      year: book.year,
      releases: [syntheticRelease],
    };

    const queueItem = queueService.buildQueueItem(syntheticItem, 'device', false, syntheticRelease);
    setQueue((prev) => [queueItem, ...prev]);

    const controller = new AbortController();
    downloadAbortRef.current.set(queueItem.id, controller);

    void executeDirectDownload(syntheticItem, syntheticRelease, {
      signal: controller.signal,
      bookIdOverride: book.id,
      onProgress: (progress, speedMbps, etaLabel) => {
        setQueue((prev) =>
          prev.map((q) =>
            q.id === queueItem.id
              ? { ...q, status: 'downloading', progress, speedMbps, etaLabel }
              : q
          )
        );
      },
    })
      .then(async (savedBook) => {
        downloadAbortRef.current.delete(queueItem.id);
        setQueue((prev) =>
          prev.map((q) =>
            q.id === queueItem.id
              ? { ...q, status: 'completed', progress: 100, speedMbps: 0, etaLabel: 'Saved' }
              : q
          )
        );
        setLibrary((prev) =>
          prev.map((b) =>
            b.id === book.id
              ? toggleBookToOffline(b, {
                  format: savedBook.format,
                  sizeMb: savedBook.sizeMb,
                  sizeLabel: savedBook.sizeLabel,
                  coverImageUrl: savedBook.coverImageUrl || b.coverImageUrl,
                  durationSeconds: savedBook.durationSeconds ?? b.durationSeconds,
                  totalChapters: savedBook.totalChapters ?? b.totalChapters,
                  audioChapters: savedBook.audioChapters ?? b.audioChapters,
                  localFilePath: savedBook.localFilePath,
                })
              : b
          )
        );
        const snap = await storageService.getSnapshot(ecosystemState === 'server_connected');
        setStorageSnapshot(snap);
      })
      .catch((err) => {
        downloadAbortRef.current.delete(queueItem.id);
        setQueue((prev) =>
          prev.map((q) =>
            q.id === queueItem.id
              ? { ...q, status: 'paused', speedMbps: 0, etaLabel: 'Error' }
              : q
          )
        );
        pushToast({
          message: 'Offline download failed',
          detail: err instanceof Error ? err.message : 'Unable to fetch file.',
          tone: 'amber',
        });
      });
  };

  // Flip a 📱 Offline item back to ☁️ Online by deleting its heavy local blob while preserving Library entry & progress
  const handleRemoveDownloadKeepInLibrary = (bookId: string) => {
    void deleteVaultBlobOnly(bookId).then(async () => {
      const snap = await storageService.getSnapshot(ecosystemState === 'server_connected');
      setStorageSnapshot(snap);
    });
    setLibrary((prev) =>
      prev.map((b) => (b.id === bookId ? toggleBookToOnline(b) : b))
    );
  };

  // Completely delete a book or audiobook from Library state, local IndexedDB vault, and Supabase when signed in
  const handleDeleteFromLibrary = useCallback(
    async (bookId: string) => {
      const target = libraryRef.current.find((b) => b.id === bookId);
      const wasOffline = target ? isBookOffline(target) : false;

      if (audioPlayerRef.current.activeBookId === bookId) {
        audioRef.current?.pause();
        loadedAudioIdRef.current = null;
        setAudioLiveDurationSec(undefined);
        setAudioPlayer((p) => ({
          ...p,
          activeBookId: null,
          isPlaying: false,
          sleepTimerEndOfChapter: false,
        }));
      }
      if (activeReaderBookId === bookId) {
        setActiveReaderBookId(null);
      }

      const res = await deleteLibraryItemCompletely(libraryRef.current, bookId, {
        deleteLocalVault: deleteVaultBook,
        deleteCloudItem: deleteNocturneLibraryItem,
        isSignedIn: ecosystemState !== 'standalone',
      });

      setLibrary(res.updatedLibrary);
      libraryService.saveLocalLibrary(res.updatedLibrary);
      const nextSeries = await libraryService.getSeries(res.updatedLibrary);
      setSeries(nextSeries);
      const snap = await storageService.getSnapshot(ecosystemState === 'server_connected');
      setStorageSnapshot(snap);
      if (res.removedBook) {
        pushToast({
          message: `Removed "${res.removedBook.title}" from Library`,
          detail: wasOffline ? 'Local file and library entry deleted.' : 'Library entry deleted.',
          tone: 'cyan',
        });
      }
    },
    [activeReaderBookId, ecosystemState, pushToast]
  );

  // Manual "Scan Device Folder" (Documents/Nocturne) handler for Settings -> Storage
  const handleScanDeviceFolder = async () => {
    const res = await relinkDeviceFolderFiles(libraryRef.current);
    if (res.relinkedCount > 0 || res.importedCount > 0) {
      setLibrary(res.updatedLibrary);
      setSeries(await libraryService.getSeries(res.updatedLibrary));
      const snap = await storageService.getSnapshot(ecosystemState === 'server_connected');
      setStorageSnapshot(snap);
    }
  };

  const handleOpenBook = (book: LibraryBook) => {
    if (book.kind === 'audiobook') {
      setAudioPlayer((p) => ({ ...p, activeBookId: book.id, isPlaying: true }));
      setActiveTab('audio');
      return;
    }
    setActiveReaderBookId(book.id);
  };

  const handleOpenBookAtChapter = (
    book: LibraryBook,
    chapter: { id: string; title: string; url?: string; chapterIndex?: number; mangadexChapterId?: string }
  ) => {
    setLibrary((prev) =>
      prev.map((b) =>
        b.id === book.id
          ? {
              ...b,
              streamUrl: chapter.url ?? b.streamUrl,
              mangadexChapterId: chapter.mangadexChapterId ?? b.mangadexChapterId,
              currentChapter:
                chapter.chapterIndex !== undefined ? chapter.chapterIndex + 1 : b.currentChapter,
              lastReadChapterId: chapter.id,
              lastReadChapterTitle: chapter.title,
              lastReadChapterUrl: chapter.url ?? b.lastReadChapterUrl,
              lastOpenedAt: Date.now(),
            }
          : b
      )
    );
    setActiveReaderBookId(book.id);
  };

  const handleRecordReadingActivity = useCallback(
    (event: { bookId: string; secondsDelta?: number; pagesTurned?: number }) => {
      const targetBook =
        libraryRef.current.find((b) => b.id === event.bookId) ??
        (ephemeralReaderBook?.id === event.bookId ? ephemeralReaderBook : undefined);
      if (!targetBook) return;
      setUsageStats((prev) =>
        recordReadingActivity(prev, targetBook, {
          secondsDelta: event.secondsDelta,
          pagesTurned: event.pagesTurned,
        })
      );
    },
    [ephemeralReaderBook]
  );

  const handleUpdateBookProgress = useCallback(
    (
      bookId: string,
      progress: number,
      chapterUpdate?: ChapterProgressEntry & { chapterIndex?: number; totalChapters?: number }
    ) => {
      const currentBook =
        libraryRef.current.find((b) => b.id === bookId) ??
        (ephemeralReaderBook?.id === bookId ? ephemeralReaderBook : undefined);
      if (currentBook) {
        const prevCh = chapterUpdate
          ? currentBook.chapterProgress?.[chapterUpdate.chapterId]
          : undefined;
        const newlyCompletedChapter = Boolean(
          chapterUpdate?.completed && !prevCh?.completed
        );
        const newlyCompletedBook = progress >= 100 && currentBook.progress < 100;
        if (newlyCompletedChapter || newlyCompletedBook) {
          setUsageStats((prev) =>
            recordReadingActivity(prev, currentBook, {
              chapterCompleted: newlyCompletedChapter,
              bookCompleted: newlyCompletedBook,
            })
          );
        }
      }
      setLibrary((prev) =>
        prev.map((b) => {
          if (b.id !== bookId) return b;
          const prevCh = chapterUpdate
            ? b.chapterProgress?.[chapterUpdate.chapterId]
            : undefined;
          const progressChanged = b.progress !== progress;
          const chapterChanged =
            Boolean(chapterUpdate) &&
            (!prevCh ||
              prevCh.progress !== chapterUpdate!.progress ||
              prevCh.completed !== chapterUpdate!.completed ||
              prevCh.currentPage !== chapterUpdate!.currentPage ||
              prevCh.totalPages !== chapterUpdate!.totalPages ||
              b.lastReadChapterId !== chapterUpdate!.chapterId);
          if (!progressChanged && !chapterChanged) return b;

          const label =
            progress >= 100
              ? '100% DONE'
              : progress <= 0
              ? 'NEW'
              : b.kind === 'audiobook'
              ? `${progress}% LISTENED`
              : `${progress}% READ`;

          if (progressChanged || chapterChanged) {
            const loc = chapterUpdate
              ? `${chapterUpdate.chapterIndex ?? 0}:${chapterUpdate.currentPage ?? 1}`
              : undefined;
            scheduleProgressCloudSync(b, progress, loc);
          }

          const nextChapterProgress = chapterUpdate
            ? {
                ...(b.chapterProgress ?? {}),
                [chapterUpdate.chapterId]: {
                  chapterId: chapterUpdate.chapterId,
                  chapterTitle: chapterUpdate.chapterTitle,
                  chapterUrl: chapterUpdate.chapterUrl,
                  progress: Math.max(prevCh?.progress ?? 0, chapterUpdate.progress),
                  completed: Boolean(prevCh?.completed || chapterUpdate.completed),
                  currentPage: chapterUpdate.currentPage,
                  totalPages: chapterUpdate.totalPages,
                  updatedAt: chapterUpdate.updatedAt,
                },
              }
            : b.chapterProgress;

          return {
            ...b,
            progress,
            statusLabel: label,
            lastOpenedAt: Date.now(),
            ...(chapterUpdate
              ? {
                  chapterProgress: nextChapterProgress,
                  lastReadChapterId: chapterUpdate.chapterId,
                  lastReadChapterTitle: chapterUpdate.chapterTitle,
                  lastReadChapterUrl: chapterUpdate.chapterUrl ?? b.lastReadChapterUrl,
                  currentChapter:
                    chapterUpdate.chapterIndex !== undefined
                      ? chapterUpdate.chapterIndex + 1
                      : b.currentChapter,
                  totalChapters: chapterUpdate.totalChapters ?? b.totalChapters,
                }
              : {}),
          };
        })
      );
    },
    [scheduleProgressCloudSync]
  );

  const handleTogglePinOffline = (bookId: string) => {
    setLibrary((prev) =>
      prev.map((b) => {
        if (b.id !== bookId) return b;
        const nextCached = !b.cachedLocally;
        const nextLocation =
          b.location === 'local' && !nextCached && connectionMode === 'connected'
            ? 'server'
            : nextCached && (b.location === 'server' || b.location === 'both')
            ? 'both'
            : !nextCached && b.location === 'both'
            ? 'server'
            : b.location;
        return { ...b, cachedLocally: nextCached, location: nextLocation };
      })
    );
  };

  const handleReorderQueue = (fromId: string, toId: string) => {
    setQueue((prev) => {
      const next = [...prev];
      const fromIdx = next.findIndex((i) => i.id === fromId);
      const toIdx = next.findIndex((i) => i.id === toId);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  };

  const handleMoveQueueStep = (id: string, direction: 'up' | 'down') => {
    setQueue((prev) => {
      const queuedIndices = prev
        .map((item, idx) => (item.status === 'queued' ? idx : -1))
        .filter((idx) => idx !== -1);
      const posInQueued = queuedIndices.findIndex((idx) => prev[idx].id === id);
      if (posInQueued === -1) return prev;
      const targetPos = direction === 'up' ? posInQueued - 1 : posInQueued + 1;
      if (targetPos < 0 || targetPos >= queuedIndices.length) return prev;
      const next = [...prev];
      const a = queuedIndices[posInQueued];
      const b = queuedIndices[targetPos];
      [next[a], next[b]] = [next[b], next[a]];
      return next;
    });
  };

  const handleExportBackup = () => {
    const json = storageService.buildBackupPayload(library);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nocturne-vault-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAudioSeek = useCallback(
    (bookId: string, seconds: number) => {
      const targetBook =
        libraryRef.current.find((b) => b.id === bookId) ??
        (ephemeralAudioBook?.id === bookId ? ephemeralAudioBook : activeAudioTrackRef.current);
      const liveDur = audioRef.current && Number.isFinite(audioRef.current.duration) && audioRef.current.duration > 0
        ? Math.floor(audioRef.current.duration)
        : audioLiveDurationSec;
      const maxSec = liveDur || targetBook?.durationSeconds || 36000;
      const clamped = Math.max(0, Math.min(maxSec, seconds));
      if (audioRef.current && audioPlayerRef.current.activeBookId === bookId) {
        audioRef.current.currentTime = clamped;
      }
      const applySeek = (b: LibraryBook): LibraryBook => {
        if (b.id !== bookId) return b;
        const nextBook: LibraryBook = { ...b, currentSeconds: clamped };
        const metrics = computeChapterPlaybackMetrics(nextBook, liveDur);
        scheduleProgressCloudSync(b, metrics.bookProgressPct, String(Math.round(clamped)));
        return {
          ...b,
          currentSeconds: clamped,
          currentChapter: metrics.chapterNumber,
          progress: metrics.bookProgressPct,
          statusLabel:
            metrics.bookProgressPct >= 100
              ? '100% DONE'
              : `${metrics.bookProgressPct}% LISTENED`,
        };
      };
      setLibrary((prev) => prev.map(applySeek));
      setEphemeralAudioBook((prev) => (prev ? applySeek(prev) : null));
    },
    [audioLiveDurationSec, ephemeralAudioBook, scheduleProgressCloudSync]
  );

  const handleAudioSkip = useCallback(
    (deltaSeconds: number) => {
      const current = activeAudioTrackRef.current;
      if (!current) return;
      const liveDur =
        audioRef.current && Number.isFinite(audioRef.current.duration) && audioRef.current.duration > 0
          ? Math.floor(audioRef.current.duration)
          : audioLiveDurationSec;
      const metrics = computeChapterPlaybackMetrics(current, liveDur);
      const minBound = metrics.mode === 'multi-track' ? 0 : metrics.chapterStart;
      const maxBound = metrics.mode === 'multi-track' ? metrics.chapterDuration : metrics.chapterEnd;
      const curRaw =
        audioRef.current && Number.isFinite(audioRef.current.currentTime)
          ? audioRef.current.currentTime
          : current.currentSeconds ?? 0;
      const nextSec = Math.max(minBound, Math.min(maxBound, Math.floor(curRaw + deltaSeconds)));
      handleAudioSeek(current.id, nextSec);
    },
    [audioLiveDurationSec, handleAudioSeek]
  );

  const handleAudioChangeRate = useCallback(
    (rate: number) => {
      setAudioPlayer((p) => ({ ...p, playbackRate: rate }));
    },
    []
  );

  const handleAudioSetSleepTimer = useCallback(
    (minutes: number | null, endOfChapter = false) => {
      setAudioPlayer((p) => ({
        ...p,
        sleepTimerMinutes: endOfChapter ? null : minutes,
        sleepTimerRemainingSec: endOfChapter ? null : minutes ? minutes * 60 : null,
        sleepTimerEndOfChapter: endOfChapter,
      }));
    },
    []
  );

  const handleAudioSelectChapter = useCallback(
    (bookId: string, chapterNum: number) => {
      const targetBook =
        libraryRef.current.find((b) => b.id === bookId) ??
        (ephemeralAudioBook?.id === bookId ? ephemeralAudioBook : undefined);
      if (targetBook) {
        const segments = getAudioChapters(targetBook, audioLiveDurationSec);
        const safeNum = Math.max(1, Math.min(segments.length, chapterNum));
        const ch = segments[safeNum - 1];
        if (ch?.streamUrl && audioRef.current && audioPlayerRef.current.activeBookId === bookId) {
          setAudioLiveDurationSec(undefined);
          audioRef.current.src = ch.streamUrl;
          audioRef.current.currentTime = 0;
          audioRef.current.playbackRate = audioPlayerRef.current.playbackRate;
          if (audioPlayerRef.current.isPlaying) {
            void audioRef.current.play().catch(() => {});
          }
        } else if (audioRef.current && audioPlayerRef.current.activeBookId === bookId) {
          const sec = ch ? Math.floor(ch.start) : 0;
          audioRef.current.currentTime = sec;
        }
      }
      const applyChapter = (b: LibraryBook): LibraryBook => {
        if (b.id !== bookId) return b;
        const segments = getAudioChapters(b, audioLiveDurationSec);
        const safeNum = Math.max(1, Math.min(segments.length, chapterNum));
        const ch = segments[safeNum - 1];
        const sec = ch?.streamUrl ? 0 : ch ? Math.floor(ch.start) : 0;
        const candidate: LibraryBook = {
          ...b,
          currentChapter: safeNum,
          currentSeconds: sec,
          streamUrl: ch?.streamUrl || b.streamUrl,
          lastReadChapterId: ch?.id ?? b.lastReadChapterId,
          lastReadChapterTitle: ch?.title ?? b.lastReadChapterTitle,
          lastOpenedAt: Date.now(),
        };
        const metrics = computeChapterPlaybackMetrics(candidate, audioLiveDurationSec);
        return {
          ...candidate,
          progress: metrics.bookProgressPct,
          statusLabel:
            metrics.bookProgressPct >= 100
              ? '100% DONE'
              : `${metrics.bookProgressPct}% LISTENED`,
        };
      };
      setLibrary((prev) => prev.map(applyChapter));
      setEphemeralAudioBook((prev) => (prev ? applyChapter(prev) : null));
    },
    [audioLiveDurationSec, ephemeralAudioBook]
  );

  const handleAudioStepChapter = useCallback(
    (bookId: string, delta: -1 | 1) => {
      const targetBook =
        libraryRef.current.find((b) => b.id === bookId) ??
        (ephemeralAudioBook?.id === bookId ? ephemeralAudioBook : undefined);
      if (!targetBook) return;
      const segments = getAudioChapters(targetBook, audioLiveDurationSec);
      const curNum = targetBook.currentChapter ?? 1;
      const nextNum = Math.max(1, Math.min(segments.length, curNum + delta));
      handleAudioSelectChapter(bookId, nextNum);
    },
    [audioLiveDurationSec, ephemeralAudioBook, handleAudioSelectChapter]
  );

  const handleToggleBookmark = useCallback(
    (item: BookmarkItem) => {
      const existing = bookmarks.find(
        (b) =>
          b.bookId === item.bookId &&
          b.chapterIndex === item.chapterIndex &&
          b.pageIndex === item.pageIndex
      );
      if (existing) {
        setBookmarks((prev) =>
          prev.filter(
            (b) =>
              !(
                b.bookId === item.bookId &&
                b.chapterIndex === item.chapterIndex &&
                b.pageIndex === item.pageIndex
              )
          )
        );
        if (ecosystemState !== 'standalone' && existing.cloudId) {
          void deleteNocturneBookmark(existing.cloudId).catch(() => {});
        }
        return;
      }

      setBookmarks((prev) => [item, ...prev]);
      if (ecosystemState !== 'standalone') {
        void addNocturneBookmark({
          item_key: item.bookId,
          location: `${item.chapterIndex}:${item.pageIndex}`,
          note: item.label,
        })
          .then((saved) => {
            setBookmarks((prev) =>
              prev.map((b) => (b.id === item.id ? { ...b, cloudId: saved.id } : b))
            );
          })
          .catch(() => {});
      }
    },
    [bookmarks, ecosystemState]
  );

  return (
    <>
      <NavigationShell
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        connectionMode={connectionMode}
        ecosystemState={ecosystemState}
        accountEmail={accountEmail}
        accountDisplayName={accountDisplayName}
        session={session}
        onOpenConnectModal={() => setConnectModalOpen(true)}
        onOpenAccountSettings={() => {
          setSettingsSubTab('power-of-simple');
          setActiveTab('settings');
        }}
        activeQueueCount={activeQueueCount}
        activeAudioTrack={activeAudioTrack}
        audioPlayer={audioPlayer}
        audioLiveDurationSec={audioLiveDurationSec}
        onToggleAudioPlay={() =>
          setAudioPlayer((p) => ({ ...p, isPlaying: !p.isPlaying }))
        }
        onAudioSeek={handleAudioSeek}
        onAudioSkip={handleAudioSkip}
        onAudioChangeRate={handleAudioChangeRate}
        onAudioSetSleepTimer={handleAudioSetSleepTimer}
        onAudioSelectChapter={handleAudioSelectChapter}
        onAudioStepChapter={handleAudioStepChapter}
        onTogglePinOffline={handleTogglePinOffline}
        onDownloadForOffline={handleDownloadForOffline}
        onRemoveDownloadKeepInLibrary={handleRemoveDownloadKeepInLibrary}
        hasAppUpdate={Boolean(updateInfo?.hasUpdate)}
      >
        {activeTab === 'discover' && (
          <DiscoverScreen
            connectionMode={connectionMode}
            isLoading={isLoadingData}
            isSearching={isSearching}
            isLoadingMore={isLoadingMore}
            pendingSourcesCount={pendingSourcesCount}
            searchStatuses={searchStatuses}
            hasMore={searchHasMore}
            sources={sources}
            smartRouting={settings.smartRouting}
            preferServerDownloaders={serverServices.preferServerDownloaders}
            onToggleSource={handleToggleSource}
            onSelectAllSourcesByTier={handleSelectAllSourcesByTier}
            catalog={catalog}
            queue={queue}
            library={library}
            onDownloadItem={handleDownloadDiscoverItem}
            onDownloadSeries={handleDownloadSeries}
            onStreamItem={handleStreamDiscoverItem}
            onAddToLibrary={handleAddToLibrary}
            onAddSeriesToLibrary={handleAddSeriesToLibrary}
            onSmartImportSeries={handleSmartImportSeries}
            onAddSmartImportedBook={handleAddSmartImportedBook}
            onOpenConnectModal={() => setConnectModalOpen(true)}
            onManageSources={() => setSourceManagerModalOpen(true)}
            onNavigateTab={(target) => navigateTo(target)}
            onSearchCatalog={handleSearchCatalog}
            onLoadMore={handleLoadMoreCatalog}
          />
        )}

        {activeTab === 'library' && (
          <LibraryScreen
            connectionMode={connectionMode}
            isLoading={isLoadingData}
            books={readableBooks}
            series={series}
            queue={queue}
            onOpenBook={handleOpenBook}
            onOpenBookAtChapter={handleOpenBookAtChapter}
            onPlayAudio={(book) => {
              setAudioPlayer((p) => ({ ...p, activeBookId: book.id, isPlaying: true }));
              setActiveTab('audio');
            }}
            onImportFile={async (input) => {
              const created = await libraryService.createImportedBook(input);
              clearDeletedLibraryTombstone(created);
              let finalBook = created;
              setLibrary((prev) => {
                const res = upsertLibraryBook(prev, created);
                finalBook = res.savedBook;
                return res.updatedLibrary;
              });
              if (ecosystemState !== 'standalone') {
                void upsertNocturneLibraryItem(libraryBookToCloudInput(finalBook)).catch(() => {});
              }
            }}
            onTogglePinOffline={handleTogglePinOffline}
            onDownloadForOffline={handleDownloadForOffline}
            onDownloadChapters={handleDownloadChaptersForOffline}
            onRemoveChaptersOffline={handleRemoveChaptersOffline}
            onMergeMissingChapters={handleMergeMissingChaptersIntoLibrary}
            sources={sources}
            smartRouting={settings.smartRouting}
            onRemoveDownloadKeepInLibrary={handleRemoveDownloadKeepInLibrary}
            onDeleteFromLibrary={handleDeleteFromLibrary}
            isSignedIn={ecosystemState !== 'standalone'}
            onMarkFinished={(bookId) => {
              const existingBook = libraryRef.current.find((b) => b.id === bookId);
              if (existingBook) {
                const nextDone = existingBook.progress < 100;
                setUsageStats((prev) =>
                  recordBookCompletion(prev, existingBook, nextDone)
                );
              }
              setLibrary((prev) =>
                prev.map((b) => {
                  if (b.id !== bookId) return b;
                  const nextDone = b.progress < 100;
                  const shouldOffloadManga =
                    nextDone &&
                    connectionMode === 'connected' &&
                    settings.autoOffloadFinishedManga &&
                    b.kind === 'manga' &&
                    (b.location === 'both' || b.location === 'server');
                  return {
                    ...b,
                    progress: nextDone ? 100 : 0,
                    statusLabel: nextDone ? '100% DONE' : 'NEW',
                    cachedLocally: shouldOffloadManga ? false : b.cachedLocally,
                    location: shouldOffloadManga ? 'server' : b.location,
                  };
                })
              );
            }}
            onSyncLibrary={async () => {
              const res = await libraryService.syncLibrary(connectionMode);
              if (res.books) {
                setLibrary(res.books);
                setSeries(await libraryService.getSeries(res.books));
              }
              if (ecosystemState !== 'standalone') {
                await syncCloudStateFromSupabase();
              }
            }}
            onOpenConnectModal={() => setConnectModalOpen(true)}
            canSendToServer={hasAnyServerDownloaderAvailable(
              connectionMode === 'connected',
              serverServices
            )}
            onSendToServer={handleRequestSendLibraryBookToServer}
          />
        )}

        {activeTab === 'audio' && (
          <AudioScreen
            connectionMode={connectionMode}
            isLoading={isLoadingData}
            isSignedIn={ecosystemState !== 'standalone'}
            audiobooks={audiobooks}
            queue={queue}
            player={audioPlayer}
            onSelectTrack={(bookId, autoPlay = true) => {
              setAudioPlayer((p) => ({
                ...p,
                activeBookId: bookId,
                isPlaying: autoPlay ? true : p.isPlaying,
              }));
            }}
            onSelectAudioChapter={(bookId, chapterIdx, streamUrl, startSeconds, resolvedChapters) => {
              setLibrary((prev) =>
                prev.map((b) =>
                  b.id === bookId
                    ? {
                        ...b,
                        currentChapter: chapterIdx + 1,
                        ...(resolvedChapters && resolvedChapters.length > 0
                          ? {
                              audioChapters: resolvedChapters,
                              totalChapters: resolvedChapters.length,
                            }
                          : {}),
                        ...(streamUrl ? { streamUrl } : {}),
                        currentSeconds:
                          startSeconds !== undefined ? startSeconds : streamUrl ? 0 : b.currentSeconds,
                        lastOpenedAt: Date.now(),
                      }
                    : b
                )
              );
              setAudioLiveDurationSec(undefined);
              loadedAudioIdRef.current = null;
              setAudioPlayer((p) => ({
                ...p,
                activeBookId: bookId,
                isPlaying: true,
              }));
            }}
            onTogglePlay={() =>
              setAudioPlayer((p) => ({ ...p, isPlaying: !p.isPlaying }))
            }
            onImportAudiobook={async (title, author, durationHours, file, format = 'M4B') => {
              const created = await libraryService.createImportedBook({
                title,
                author,
                format,
                durationHours,
                sizeMb: file
                  ? Math.max(0.5, +(file.size / (1024 * 1024)).toFixed(2))
                  : durationHours * 58,
                file,
              });
              clearDeletedLibraryTombstone(created);
              let finalBook = created;
              setLibrary((prev) => {
                const res = upsertLibraryBook(prev, created);
                finalBook = res.savedBook;
                return res.updatedLibrary;
              });
              if (ecosystemState !== 'standalone') {
                void upsertNocturneLibraryItem(libraryBookToCloudInput(finalBook)).catch(() => {});
              }
              setAudioPlayer((p) => ({ ...p, activeBookId: finalBook.id, isPlaying: true }));
            }}
            onTogglePinOffline={handleTogglePinOffline}
            onDownloadForOffline={handleDownloadForOffline}
            onRemoveDownloadKeepInLibrary={handleRemoveDownloadKeepInLibrary}
            onDeleteFromLibrary={handleDeleteFromLibrary}
            onOpenConnectModal={() => setConnectModalOpen(true)}
            canSendToServer={hasAnyServerDownloaderAvailable(
              connectionMode === 'connected',
              serverServices
            )}
            onSendToServer={handleRequestSendLibraryBookToServer}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsScreen
            initialSubTab={settingsSubTab}
            onSubTabChange={setSettingsSubTab}
            connectionMode={connectionMode}
            ecosystemState={ecosystemState}
            accountEmail={accountEmail}
            unclaimedServer={unclaimedServer}
            isLoading={isLoadingData}
            session={session}
            books={library}
            snapshot={storageSnapshot}
            sources={sources}
            presets={presets}
            settings={settings}
            serverServices={serverServices}
            onUpdateServerService={handleUpdateServerService}
            onTestServerService={handleTestServerService}
            onTogglePreferServerDownloaders={handleTogglePreferServerDownloaders}
            queue={queue}
            activeQueueCount={activeQueueCount}
            usageStats={usageStats}
            onToggleQueuePause={(id) => {
              const target = queue.find((item) => item.id === id);
              if (target && target.origin === 'server') {
                void queueService.toggleServerTransfer(target).catch((err) => {
                  pushToast({
                    message: 'Server queue action failed',
                    detail: err instanceof Error ? err.message : 'Unable to toggle qBittorrent transfer.',
                    tone: 'amber',
                  });
                });
              } else if (target && target.status !== 'paused') {
                downloadAbortRef.current.get(id)?.abort();
              }
              setQueue((prev) =>
                prev.map((item) =>
                  item.id === id
                    ? {
                        ...item,
                        status: item.status === 'paused' ? 'downloading' : 'paused',
                      }
                    : item
                )
              );
            }}
            onCancelQueueItem={(id) => {
              const target = queue.find((item) => item.id === id);
              if (target && target.origin === 'server') {
                void queueService.cancelServerTransfer(target).catch((err) => {
                  pushToast({
                    message: 'Failed to cancel server transfer',
                    detail: err instanceof Error ? err.message : 'Unable to delete qBittorrent transfer.',
                    tone: 'amber',
                  });
                });
              } else {
                downloadAbortRef.current.get(id)?.abort();
              }
              setQueue((prev) => prev.filter((item) => item.id !== id));
            }}
            onPromoteQueueRequested={(id) => {
              setQueue((prev) =>
                prev.map((item) =>
                  item.id === id
                    ? {
                        ...item,
                        status: prev.some(
                          (q) => q.status === 'downloading' && q.origin === item.origin
                        )
                          ? 'queued'
                          : 'downloading',
                        speedMbps: item.origin === 'server' ? 5.8 : 3.9,
                        etaLabel: '00:18 left',
                      }
                    : item
                )
              );
            }}
            onReorderQueue={handleReorderQueue}
            onMoveQueueStep={handleMoveQueueStep}
            onCleanUpQueue={() => {
              setQueue((prev) => prev.filter((i) => i.status !== 'completed'));
            }}
            onRefreshQueue={async () => {
              const refreshed = await queueService.getQueue(ecosystemState === 'server_connected');
              setQueue(refreshed);
            }}
            onUpdateSettings={handleUpdateSettings}
            onUpdateSmartRouting={handleUpdateSmartRouting}
            onToggleSource={handleToggleSource}
            onMoveSourcePriority={handleMoveSourcePriority}
            onTestSource={handleTestSource}
            onAddSource={handleAddSource}
            onUpdateSource={handleUpdateSource}
            onDeleteSource={handleDeleteSource}
            onAddPreset={handleAddPreset}
            onSignInCredentials={handleSignInCredentials}
            onLinkServer={handleLinkServer}
            onClaimServer={handleClaimServer}
            onTestConnection={handleTestConnection}
            onDisconnect={handleSwitchToStandalone}
            onOpenConnectModal={() => setConnectModalOpen(true)}
            onEvictCache={(bookId) => {
              void deleteVaultBook(bookId).then(async () => {
                const snap = await storageService.getSnapshot(ecosystemState === 'server_connected');
                setStorageSnapshot(snap);
              });
              setLibrary((prev) =>
                prev.map((b) =>
                  b.id === bookId
                    ? {
                        ...b,
                        cachedLocally: false,
                        location: b.location === 'both' ? 'server' : b.location,
                      }
                    : b
                )
              );
            }}
            onCleanUpFiles={() => {
              void clearVaultCategory('cache').then(async () => {
                const snap = await storageService.getSnapshot(ecosystemState === 'server_connected');
                setStorageSnapshot(snap);
              });
              setLibrary((prev) =>
                prev.map((b) =>
                  b.progress === 100
                    ? {
                        ...b,
                        cachedLocally: false,
                        location: b.location === 'both' ? 'server' : b.location,
                      }
                    : b
                )
              );
            }}
            onExportBackup={handleExportBackup}
            onScanDeviceFolder={handleScanDeviceFolder}
            updateInfo={updateInfo}
            updateError={updateError}
            checkingUpdate={checkingUpdate}
            onCheckUpdates={handleCheckUpdates}
            onUpdateNotice={(ok, message) =>
              pushToast({
                message: ok ? 'App Update' : 'Update Notice',
                detail: message,
                tone: ok ? 'emerald' : 'amber',
              })
            }
            onSyncNow={async () => {
              const snap = await storageService.getSnapshot(ecosystemState === 'server_connected');
              setStorageSnapshot(snap);
              if (ecosystemState !== 'standalone') {
                await syncCloudStateFromSupabase();
              }
            }}
            onOpenBook={handleOpenBook}
          />
        )}
      </NavigationShell>

      <SourceManagerModal
        open={sourceManagerModalOpen}
        onClose={() => setSourceManagerModalOpen(false)}
        connectionMode={connectionMode}
        sources={sources}
        presets={presets}
        smartRouting={settings.smartRouting}
        onUpdateSmartRouting={handleUpdateSmartRouting}
        onToggleSource={handleToggleSource}
        onMovePriority={handleMoveSourcePriority}
        onTestSource={handleTestSource}
        onAddSource={handleAddSource}
        onUpdateSource={handleUpdateSource}
        onDeleteSource={handleDeleteSource}
        onAddPreset={handleAddPreset}
        onOpenConnectModal={() => setConnectModalOpen(true)}
      />

      {/* UNIFIED SIGN IN WITH POWER OF SIMPLE / MODE SWITCHER MODAL */}
      <PowerOfSimpleModal
        open={connectModalOpen}
        connectionMode={connectionMode}
        ecosystemState={ecosystemState}
        accountEmail={accountEmail}
        session={session}
        unclaimedServer={unclaimedServer}
        onClose={() => setConnectModalOpen(false)}
        onSignInCredentials={handleSignInCredentials}
        onSignUpCredentials={handleSignUpCredentials}
        onSignInQr={handleSignInQr}
        onCreateQrSession={handleCreateQrSession}
        onLinkServer={handleLinkServer}
        onClaimServer={handleClaimServer}
        onSwitchToStandalone={handleSwitchToStandalone}
        onOpenSettingsTab={() => {
          setSettingsSubTab('power-of-simple');
          setActiveTab('settings');
        }}
      />

      {/* SPECIALIZED DUAL-ENGINE READERS */}
      {activeReaderBook && activeReaderBook.kind === 'manga' && (
        <MangaReader
          book={activeReaderBook}
          bookmarks={bookmarks}
          onClose={() => setActiveReaderBookId(null)}
          onUpdateProgress={handleUpdateBookProgress}
          onToggleBookmark={handleToggleBookmark}
          onRecordReadingActivity={handleRecordReadingActivity}
        />
      )}

      {activeReaderBook && activeReaderBook.kind === 'book' && (
        <EpubReader
          book={activeReaderBook}
          highlights={highlights}
          bookmarks={bookmarks}
          onClose={() => setActiveReaderBookId(null)}
          onUpdateProgress={handleUpdateBookProgress}
          onAddHighlight={(item) => {
            setHighlights((prev) => [item, ...prev]);
          }}
          onRemoveHighlight={(id) =>
            setHighlights((prev) => prev.filter((h) => h.id !== id))
          }
          onToggleBookmark={handleToggleBookmark}
          onRecordReadingActivity={handleRecordReadingActivity}
        />
      )}

      {/* SEND TO SERVER CHAPTER / BATCH PROMPT */}
      <SendToServerChapterModal
        open={serverPromptState.open}
        title={serverPromptState.title}
        author={serverPromptState.author}
        kind={serverPromptState.kind}
        coverImageUrl={serverPromptState.coverImageUrl}
        coverTheme={serverPromptState.coverTheme}
        backendName={serverPromptState.backendName}
        chapters={serverPromptState.chapters}
        loadingChapters={serverPromptState.loadingChapters}
        alreadySentIds={serverPromptState.alreadySentIds}
        defaultPickStyle={settings.serverChapterPickStyle ?? 'count'}
        defaultCount={settings.serverChapterDefaultCount ?? 10}
        onSavePreference={({ pickStyle, defaultCount }) => {
          handleUpdateSettings({
            serverChapterPickStyle: pickStyle,
            serverChapterDefaultCount: defaultCount,
          });
        }}
        onConfirm={(selectedChapters) => {
          const item = serverPromptState.item;
          if (!item) return;
          setServerPromptState((prev) => ({ ...prev, open: false }));
          executeServerDownloadNow(item, serverPromptState.release, {
            selectedChapters,
            libraryBookId: serverPromptState.libraryBookId,
            backendId: serverPromptState.backendId,
            mangaId: serverPromptState.mangaId,
            totalChapters: serverPromptState.chapters.length,
          });
        }}
        onClose={() =>
          setServerPromptState((prev) => ({ ...prev, open: false }))
        }
      />

      {/* CRITICAL / ACTIONABLE TOAST NOTIFICATION */}
      {toast && (
        <div
          role="status"
          className="fixed toast-safe-top left-4 right-4 sm:left-auto sm:w-full sm:max-w-sm z-[60] glass-panel-elevated rounded-2xl px-4 py-3 border border-cyan-500/55 shadow-[0_12px_34px_rgba(0,0,0,0.5)] flex items-start justify-between gap-3"
        >
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-slate-900 dark:text-white break-words">
              {toast.message}
            </p>
            {toast.detail && (
              <p className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-300 break-words line-clamp-3 mt-0.5">
                {toast.detail}
              </p>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {toast.actionLabel && toast.onAction && (
              <button
                type="button"
                onClick={() => {
                  toast.onAction?.();
                  setToast(null);
                }}
                className="min-h-[32px] px-3 py-1 rounded-lg grad-cyan text-slate-950 text-[11px] font-bold whitespace-nowrap cursor-pointer"
              >
                {toast.actionLabel}
              </button>
            )}
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => setToast(null)}
              className="min-w-[28px] min-h-[28px] rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-500/15 text-xs font-bold cursor-pointer"
            >
              ×
            </button>
          </div>
        </div>
      )}
    </>
  );
}
