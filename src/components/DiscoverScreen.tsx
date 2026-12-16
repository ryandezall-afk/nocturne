import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookImage,
  BookOpen,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  Headphones,
  Layers,
  Loader2,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Search,
  Server,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Star,
  X,
  Zap,
} from 'lucide-react';
import {
  ConnectionMode,
  DiscoverFilter,
  DiscoverItem,
  LibraryBook,
  QueueItem,
  QueueOrigin,
  SearchSource,
  SmartRoutingRules,
  SourceCoverageBreakdown,
  SourceCoverageItem,
  SourceReleaseOption,
  SourceSearchStatus,
} from '../types/nocturne';
import { fetchMangaDexChapterList } from '../services/api';
import { formatNumberRanges } from '../services/searchGrouping';
import { BookCover } from './BookCover';
import { SeriesDetailModal } from './SeriesDetailModal';

interface DiscoverScreenProps {
  connectionMode: ConnectionMode;
  isLoading: boolean;
  isSearching?: boolean;
  isLoadingMore?: boolean;
  pendingSourcesCount?: number;
  searchStatuses?: SourceSearchStatus[];
  hasMore?: boolean;
  sources: SearchSource[];
  smartRouting: SmartRoutingRules;
  onToggleSource: (sourceId: string) => void;
  onSelectAllSourcesByTier: (tier: 'direct' | 'server', enableAll: boolean) => void;
  catalog: DiscoverItem[];
  queue: QueueItem[];
  library: LibraryBook[];
  onDownloadItem: (
    item: DiscoverItem,
    target: QueueOrigin,
    release?: SourceReleaseOption
  ) => void;
  onDownloadSeries?: (
    entries: Array<{ item: DiscoverItem; release: SourceReleaseOption }>,
    target: QueueOrigin,
    seriesTitle: string
  ) => void;
  onStreamItem?: (item: DiscoverItem, release?: SourceReleaseOption) => void;
  onAddToLibrary?: (item: DiscoverItem, release?: SourceReleaseOption) => void;
  onAddSeriesToLibrary?: (
    entries: Array<{ item: DiscoverItem; release: SourceReleaseOption }>,
    seriesTitle: string
  ) => void;
  onOpenConnectModal: () => void;
  onManageSources: () => void;
  onNavigateTab: (target: 'settings:queue' | 'library') => void;
  onSearchCatalog?: (
    query: string,
    kindFilter?: DiscoverFilter,
    bypassCache?: boolean,
    browseBySourceId?: string
  ) => void;
  onLoadMore?: () => void;
}

const FILTER_OPTIONS: { id: DiscoverFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'book', label: 'Books' },
  { id: 'manga', label: 'Manga' },
  { id: 'light-novel', label: 'Light Novels' },
  { id: 'audiobook', label: 'Audiobooks' },
];

function getMediaTypeMeta(item: DiscoverItem) {
  if (item.kind === 'audiobook') {
    return {
      label: 'Audiobook',
      icon: Headphones,
      className:
        'bg-emerald-500/12 dark:bg-[#00E676]/12 text-emerald-700 dark:text-[#00E676] border-emerald-500/35 dark:border-[#00E676]/35',
    };
  }
  if (item.kind === 'manga') {
    return {
      label: 'Manga',
      icon: BookImage,
      className:
        'bg-pink-500/12 dark:bg-[#FF007F]/15 text-pink-700 dark:text-[#FF66B2] border-pink-500/35 dark:border-[#FF007F]/40',
    };
  }
  if (item.kind === 'series') {
    const isMangaSeries = item.format === 'CBZ' || item.format === 'CBR';
    const isAudioSeries = item.format === 'M4B' || item.format === 'MP3';
    return {
      label: isMangaSeries
        ? 'Manga Series'
        : isAudioSeries
        ? 'Audiobook Series'
        : 'Book Series',
      icon: Layers,
      className:
        'bg-violet-500/12 dark:bg-[#A855F7]/15 text-violet-700 dark:text-[#D8B4FE] border-violet-500/35 dark:border-[#A855F7]/40',
    };
  }
  return {
    label: 'Book',
    icon: BookOpen,
    className:
      'bg-cyan-500/12 dark:bg-[#00F2FE]/12 text-cyan-700 dark:text-[#00F2FE] border-cyan-500/35 dark:border-[#00F2FE]/35',
  };
}

interface SmartPickEvaluation {
  bestRelease: SourceReleaseOption;
  bestSourceId: string;
  allOptions: SourceReleaseOption[];
  visibleBreakdowns: SourceCoverageBreakdown[];
  routedTarget: QueueOrigin;
  requiresServerConnect: boolean;
  reasonSummary: string;
}

function evaluateSmartPick(
  item: DiscoverItem,
  sourcesById: Map<string, SearchSource>,
  isConnected: boolean,
  rules: SmartRoutingRules
): SmartPickEvaluation | null {
  const baseReleases: SourceReleaseOption[] =
    item.releases && item.releases.length > 0
      ? item.releases
      : [
          {
            id: `fallback-${item.id}`,
            sourceId: item.sourceId,
            sourceName: item.sourceName,
            sourceTier: item.sourceTier,
            format: item.format,
            sizeLabel: item.sizeLabel,
            sizeMb: item.sizeMb,
            durationLabel: item.durationLabel,
            seeds: item.sourceTier === 'server' ? item.seeds : undefined,
            isDirect: item.sourceTier === 'direct',
            vpnProtected: item.sourceTier === 'server',
          },
        ];

  // Filter releases against enabled sources (keep server options visible in standalone so users can connect)
  const visibleOptions = baseReleases.filter((rel) => {
    const src = sourcesById.get(rel.sourceId);
    if (!src) return true;
    if (rel.sourceTier === 'direct') return src.enabled;
    return isConnected ? src.enabled : true;
  });

  if (visibleOptions.length === 0) return null;

  const rawBreakdowns: SourceCoverageBreakdown[] =
    item.sourceBreakdowns && item.sourceBreakdowns.length > 0
      ? item.sourceBreakdowns
      : [
          {
            sourceId: item.sourceId,
            sourceName: item.sourceName,
            sourceTier: item.sourceTier,
            protocolBadge: item.sourceTier === 'server' ? 'VPN Torrent' : 'Direct',
            itemCount: 1,
            unit: item.kind === 'manga' ? 'chapters' : 'books',
            coverageLabel:
              item.kind === 'manga'
                ? 'Live Chapters'
                : item.kind === 'audiobook'
                  ? '1 Audiobook'
                  : '1 Book',
            bestFormat: item.format,
            items: [
              {
                id: item.id,
                title: item.title,
                format: item.format,
                sizeLabel: item.sizeLabel,
                sizeMb: item.sizeMb,
                durationLabel: item.durationLabel,
                release: visibleOptions[0],
                discoverItem: item,
              },
            ],
            mangadexMangaId: item.mangadexMangaId,
            chaptersLoaded: !item.mangadexMangaId,
          },
        ];

  const visibleBreakdowns = rawBreakdowns.filter((bd) => {
    const src = sourcesById.get(bd.sourceId);
    if (!src) return true;
    if (bd.sourceTier === 'direct') return src.enabled;
    return isConnected ? src.enabled : true;
  });

  const completenessBySource = new Map(
    visibleBreakdowns.map((bd) => [bd.sourceId, bd.itemCount])
  );

  // Actionable options for Smart Pick right now
  const actionable = isConnected
    ? visibleOptions
    : visibleOptions.filter((r) => r.sourceTier === 'direct');

  const pool = actionable.length > 0 ? actionable : visibleOptions;
  const requiresServerConnect = !isConnected && actionable.length === 0;

  // Respect minimum torrent seeds if at least one candidate satisfies it
  const healthyPool = pool.filter(
    (r) => r.isDirect || (r.seeds ?? 0) >= rules.minTorrentSeeds
  );
  const candidates = healthyPool.length > 0 ? healthyPool : pool;

  const scoreRelease = (rel: SourceReleaseOption): number => {
    let score = 0;
    const src = sourcesById.get(rel.sourceId);

    // 0. Completeness weight (highest book/chapter count wins)
    const count = completenessBySource.get(rel.sourceId) ?? 1;
    score += Math.min(180, count * 18);

    // 1. Format preference weight
    if (item.kind === 'audiobook') {
      if (rel.format === rules.preferredAudioFormat) score += 120;
    } else if (item.kind === 'book' || item.kind === 'series') {
      if (
        rules.preferredBookFormat !== 'ANY' &&
        rel.format === rules.preferredBookFormat
      ) {
        score += 120;
      }
    } else if (item.kind === 'manga') {
      if (rel.format === 'CBZ') score += 60;
    }

    // 2. Mode & connected preference weight
    if (isConnected) {
      if (rules.connectedPreference === 'server-torrents') {
        score += rel.sourceTier === 'server' ? 95 : 25;
      } else {
        score += rel.sourceTier === 'direct' ? 95 : 25;
      }
    } else {
      score += rel.sourceTier === 'direct' ? 140 : 0;
    }

    // 3. Source priority tie-breaker (priority 1 gets highest boost)
    const prio = src?.priority ?? 10;
    score += Math.max(0, 45 - prio * 6);

    // 4. Seed / VPN quality bonus
    if (rel.vpnProtected) score += 10;
    if (rel.seeds) score += Math.min(25, Math.round(rel.seeds / 10));

    return score;
  };

  const sortedAll = [...visibleOptions].sort(
    (a, b) => scoreRelease(b) - scoreRelease(a)
  );
  const bestRelease = [...candidates].sort(
    (a, b) => scoreRelease(b) - scoreRelease(a)
  )[0];

  const routedTarget: QueueOrigin =
    bestRelease.sourceTier === 'server' ? 'server' : 'device';

  const bestBd = visibleBreakdowns.find((b) => b.sourceId === bestRelease.sourceId);
  const reasonParts: string[] = [];
  if (bestBd && bestBd.itemCount > 1) {
    reasonParts.push(bestBd.coverageLabel);
  }
  if (bestRelease.isDirect) {
    reasonParts.push(`Direct ${bestRelease.format}`);
    if (!bestBd || bestBd.itemCount <= 1) reasonParts.push(bestRelease.sizeLabel);
  } else {
    reasonParts.push(bestRelease.format);
    if (bestRelease.seeds !== undefined) {
      reasonParts.push(`${bestRelease.seeds} Seeds`);
    }
    if (bestRelease.vpnProtected) {
      reasonParts.push('VPN');
    }
  }

  return {
    bestRelease,
    bestSourceId: bestRelease.sourceId,
    allOptions: sortedAll,
    visibleBreakdowns,
    routedTarget,
    requiresServerConnect,
    reasonSummary: `${bestRelease.sourceName} (${reasonParts.join(' · ')})`,
  };
}

export const DiscoverScreen: React.FC<DiscoverScreenProps> = ({
  connectionMode,
  isLoading,
  isSearching = false,
  isLoadingMore = false,
  pendingSourcesCount = 0,
  searchStatuses = [],
  hasMore = false,
  sources,
  smartRouting,
  onToggleSource,
  onSelectAllSourcesByTier,
  catalog,
  queue,
  library,
  onDownloadItem,
  onDownloadSeries,
  onStreamItem,
  onAddToLibrary,
  onAddSeriesToLibrary,
  onOpenConnectModal,
  onManageSources,
  onNavigateTab,
  onSearchCatalog,
  onLoadMore,
}) => {
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<DiscoverFilter>('all');
  const [browseSourceId, setBrowseSourceId] = useState<string | undefined>(undefined);
  const [selectedDetailItem, setSelectedDetailItem] = useState<DiscoverItem | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [secondaryOpen, setSecondaryOpen] = useState(false);
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [expandedSourceRows, setExpandedSourceRows] = useState<Record<string, boolean>>({});
  const [lazyMangaMap, setLazyMangaMap] = useState<
    Record<
      string,
      {
        loading: boolean;
        total: number;
        items: SourceCoverageItem[];
        coverageLabel: string;
        countLabel: string;
        error?: string;
      }
    >
  >({});
  const didMountSearchRef = useRef(false);

  const isConnected = connectionMode === 'connected';

  useEffect(() => {
    setSecondaryOpen(false);
  }, [connectionMode]);

  useEffect(() => {
    if (!onSearchCatalog) return;
    if (!didMountSearchRef.current) {
      didMountSearchRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      onSearchCatalog(query, kindFilter, false, browseSourceId);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [query, kindFilter, browseSourceId, onSearchCatalog]);

  const sourcesById = useMemo(
    () => new Map(sources.map((s) => [s.id, s])),
    [sources]
  );

  const directSources = useMemo(
    () =>
      sources
        .filter((s) => s.tier === 'direct')
        .sort((a, b) => a.priority - b.priority),
    [sources]
  );
  const serverSources = useMemo(
    () =>
      sources
        .filter((s) => s.tier === 'server')
        .sort((a, b) => a.priority - b.priority),
    [sources]
  );

  const activeDirectCount = directSources.filter((s) => s.enabled).length;
  const activeServerCount = isConnected
    ? serverSources.filter((s) => s.enabled).length
    : 0;
  const activeCount = activeDirectCount + activeServerCount;

  const allDirectEnabled =
    directSources.length > 0 && directSources.every((s) => s.enabled);
  const allServerEnabled =
    serverSources.length > 0 && serverSources.every((s) => s.enabled);

  const evaluatedResults = useMemo(() => {
    return catalog
      .map((item) => {
        if (kindFilter !== 'all') {
          if (kindFilter === 'light-novel') {
            const isLnLike =
              Boolean(item.isLightNovel) ||
              item.catalogSource === 'web-novel' ||
              item.sourceId === 'read-novel-full' ||
              item.sourceId === 'tapas-novels' ||
              item.sourceId === 'syosetu';
            if (!isLnLike) return null;
          } else if (kindFilter === 'book') {
            const isBookLike =
              !item.isLightNovel &&
              (item.kind === 'book' ||
                (item.kind === 'series' &&
                  item.format !== 'CBZ' &&
                  item.format !== 'CBR' &&
                  item.format !== 'MP3' &&
                  item.format !== 'M4B'));
            if (!isBookLike) return null;
          } else if (kindFilter === 'manga') {
            const isMangaLike =
              !item.isLightNovel &&
              (item.kind === 'manga' || item.format === 'CBZ' || item.format === 'CBR');
            if (!isMangaLike) return null;
          } else if (kindFilter === 'audiobook') {
            const isAudioLike =
              item.kind === 'audiobook' ||
              item.format === 'M4B' ||
              item.format === 'MP3' ||
              (item.isCatalogOnly && item.kind === 'series' && !item.isLightNovel);
            if (!isAudioLike) return null;
          }
        }
        const evaluation = evaluateSmartPick(
          item,
          sourcesById,
          isConnected,
          smartRouting
        );
        if (!evaluation) return null;
        return { item, evaluation };
      })
      .filter(
        (entry): entry is { item: DiscoverItem; evaluation: SmartPickEvaluation } =>
          entry !== null
      );
  }, [catalog, isConnected, kindFilter, smartRouting, sourcesById]);

  const failedSources = useMemo(
    () => searchStatuses.filter((s) => s.status === 'error' && s.error !== 'Cancelled'),
    [searchStatuses]
  );

  const loadMangaDexChaptersLazy = (
    item: DiscoverItem,
    mangaId: string,
    sourceName: string,
    forceRetry = false
  ) => {
    const existing = lazyMangaMap[mangaId];
    if (existing && !forceRetry && !existing.error) return;
    setLazyMangaMap((prev) => ({
      ...prev,
      [mangaId]: {
        loading: true,
        total: item.volumeCount ?? 0,
        items: [],
        coverageLabel: 'Loading chapters...',
        countLabel: item.totalCountLabel || 'Manga Series',
      },
    }));

    void fetchMangaDexChapterList(mangaId, 100).then(({ total, chapters, externalOnly, error }) => {
      const nums = chapters
        .map((c) => Number(c.chapter))
        .filter((n) => Number.isFinite(n) && n > 0);
      const range = formatNumberRanges(nums, 'chapters');
      const displayTotal = Math.max(total, chapters.length);
      const countLabel = `${displayTotal} ${displayTotal === 1 ? 'Chapter' : 'Chapters'}`;
      const coverageLabel = range ? `${countLabel} (${range})` : countLabel;

      const covItems: SourceCoverageItem[] = chapters.map((ch) => {
        const chNum = Number(ch.chapter);
        const rel: SourceReleaseOption = {
          id: `rel-md-${mangaId}-${ch.id}`,
          sourceId: 'mangadex',
          sourceName,
          sourceTier: 'direct',
          format: 'CBZ',
          sizeLabel: ch.pages ? `${Math.max(4, Math.round(ch.pages * 0.7))} MB` : '18 MB',
          sizeMb: ch.pages ? Math.max(4, Math.round(ch.pages * 0.7)) : 18,
          isDirect: true,
          qualityNote: `MangaDex Ch. ${ch.chapter}`,
          mangadexChapterId: ch.id,
        };
        return {
          id: `md-ch-${ch.id}`,
          title: `${item.title} — ${ch.title}`,
          number: Number.isFinite(chNum) ? chNum : undefined,
          numberLabel: `Ch. ${ch.chapter}`,
          format: 'CBZ',
          sizeLabel: rel.sizeLabel,
          sizeMb: rel.sizeMb,
          release: rel,
          discoverItem: {
            ...item,
            id: `mangadex-${mangaId}-ch-${ch.id}`,
            title: `${item.title} — ${ch.title}`,
            releases: [rel],
          },
        };
      });

      setLazyMangaMap((prev) => ({
        ...prev,
        [mangaId]: {
          loading: false,
          total: displayTotal,
          items: covItems,
          error,
          coverageLabel: error
            ? error
            : displayTotal > 0
            ? coverageLabel
            : externalOnly
            ? 'Licensed external chapters only on MangaDex (try MangaPill / WeebCentral)'
            : 'No self-hosted English chapters on MangaDex',
          countLabel: displayTotal > 0 ? countLabel : 'Manga',
        },
      }));
    });
  };

  const getItemState = (item: DiscoverItem) => {
    const inQueue = queue.find(
      (q) =>
        (q.discoverId === item.id ||
          q.title.toLowerCase() === item.title.toLowerCase()) &&
        q.status !== 'completed'
    );
    if (inQueue) return { state: 'queued' as const, queueItem: inQueue };

    const inLib = library.find(
      (b) =>
        (b.id === item.id ||
          b.id === `vault-${item.id}` ||
          b.title.toLowerCase() === item.title.toLowerCase()) &&
        (isConnected || b.cachedLocally || b.storageMode === 'stream' || b.location === 'stream')
    );
    if (inLib) return { state: 'library' as const, book: inLib };
    return { state: 'available' as const };
  };

  const toggleCardDrawer = (item: DiscoverItem, breakdowns: SourceCoverageBreakdown[]) => {
    const willOpen = !expandedCards[item.id];
    setExpandedCards((prev) => ({ ...prev, [item.id]: willOpen }));
    if (willOpen) {
      for (const bd of breakdowns) {
        if (bd.mangadexMangaId) {
          loadMangaDexChaptersLazy(item, bd.mangadexMangaId, bd.sourceName);
        }
      }
    }
  };

  const toggleSourceRow = (
    rowKey: string,
    item: DiscoverItem,
    bd: SourceCoverageBreakdown
  ) => {
    const willOpen = !expandedSourceRows[rowKey];
    setExpandedSourceRows((prev) => ({ ...prev, [rowKey]: willOpen }));
    if (willOpen && bd.mangadexMangaId) {
      loadMangaDexChaptersLazy(item, bd.mangadexMangaId, bd.sourceName);
    }
  };

  const renderDirectSourceGrid = () => (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-mono-tech text-cyan-700 dark:text-[#00F2FE]">
          <Smartphone className="w-3.5 h-3.5 shrink-0" />
          <span>
            On-Device Direct ({activeDirectCount}/{directSources.length})
          </span>
        </div>
        <button
          type="button"
          onClick={() => onSelectAllSourcesByTier('direct', !allDirectEnabled)}
          className="min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-slate-300 dark:border-[#2D3359] bg-white/70 dark:bg-[#161B36]/80 text-slate-700 dark:text-slate-200 hover:border-cyan-500 dark:hover:border-[#00F2FE] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {allDirectEnabled ? 'Clear Direct' : 'Select All'}
        </button>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        {directSources.map((src) => (
          <button
            key={src.id}
            type="button"
            role="checkbox"
            aria-checked={src.enabled}
            onClick={() => onToggleSource(src.id)}
            className={`min-h-[54px] flex items-start gap-2.5 p-2.5 rounded-xl text-left transition-all cursor-pointer border ${
              src.enabled
                ? 'bg-cyan-500/10 dark:bg-[#162040]/90 border-cyan-500/70 dark:border-[#00F2FE]/70 shadow-[0_0_16px_rgba(0,242,254,0.12)]'
                : 'bg-white/50 dark:bg-[#101428]/70 border-slate-200 dark:border-[#22263F] hover:border-slate-300 dark:hover:border-[#343B66]'
            }`}
          >
            <span
              className={`mt-0.5 w-5 h-5 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                src.enabled
                  ? 'bg-cyan-500 dark:bg-[#00F2FE] text-slate-950'
                  : 'border border-slate-400 dark:border-slate-600 bg-transparent'
              }`}
            >
              {src.enabled && <Check className="w-3.5 h-3.5 stroke-[3]" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-semibold text-slate-900 dark:text-white truncate">
                {src.name}
              </span>
              <span className="block text-[10px] font-mono-tech text-slate-500 dark:text-slate-400 truncate">
                {src.mediaTypes.map((m) => m.charAt(0).toUpperCase() + m.slice(1)).join(' · ')}
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );

  const renderServerSourceGrid = () => (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-mono-tech text-violet-600 dark:text-[#C084FC]">
          <Server className="w-3.5 h-3.5 shrink-0" />
          <span>
            {isConnected
              ? `Server-Powered Indexers (${activeServerCount}/${serverSources.length})`
              : 'Server-Powered Indexers (Unlocked when Connected)'}
          </span>
        </div>
        {isConnected ? (
          <button
            type="button"
            onClick={() => onSelectAllSourcesByTier('server', !allServerEnabled)}
            className="min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-slate-300 dark:border-[#2D3359] bg-white/70 dark:bg-[#161B36]/80 text-slate-700 dark:text-slate-200 hover:border-violet-500 dark:hover:border-[#A855F7] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {allServerEnabled ? 'Clear Server' : 'Select All'}
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenConnectModal}
            className="min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-mono-tech font-semibold text-violet-600 dark:text-[#C084FC] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Connect to Unlock
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {serverSources.map((src) => {
          const locked = !isConnected;
          return (
            <button
              key={src.id}
              type="button"
              role={locked ? 'button' : 'checkbox'}
              aria-checked={locked ? undefined : src.enabled}
              onClick={() => {
                if (locked) {
                  onOpenConnectModal();
                } else {
                  onToggleSource(src.id);
                }
              }}
              className={`min-h-[54px] flex items-start gap-2.5 p-2.5 rounded-xl text-left transition-all cursor-pointer border ${
                locked
                  ? 'opacity-70 hover:opacity-100 bg-slate-100/60 dark:bg-[#0E1123]/80 border-violet-500/35 hover:border-violet-500/70'
                  : src.enabled
                  ? 'bg-violet-500/12 dark:bg-[#1E163B]/90 border-violet-500/70 dark:border-[#A855F7]/75 shadow-[0_0_16px_rgba(127,0,255,0.16)]'
                  : 'bg-white/50 dark:bg-[#101428]/70 border-slate-200 dark:border-[#22263F]'
              }`}
            >
              <span
                className={`mt-0.5 w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
                  locked
                    ? 'bg-violet-500/20 text-violet-600 dark:text-[#C084FC]'
                    : src.enabled
                    ? 'bg-violet-500 dark:bg-[#A855F7] text-white'
                    : 'border border-slate-400 dark:border-slate-600'
                }`}
              >
                {locked ? (
                  <Lock className="w-3 h-3" />
                ) : (
                  src.enabled && <Check className="w-3.5 h-3.5 stroke-[3]" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {src.name}
                  </span>
                  {locked ? (
                    <span className="text-[10px] font-mono-tech font-semibold text-violet-700 dark:text-[#D8B4FE] whitespace-nowrap shrink-0">
                      Server Required
                    </span>
                  ) : (
                    src.vpnProtected && (
                      <span className="text-[10px] font-mono-tech text-emerald-600 dark:text-[#00E676] flex items-center gap-0.5 shrink-0">
                        <Shield className="w-3 h-3" />
                        VPN
                      </span>
                    )
                  )}
                </span>
                <span className="block text-[10px] font-mono-tech text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {src.subtitle}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="space-y-4 pb-8">
      {/* Screen Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-1.5">
        <div>
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900 dark:text-white">
            Discover
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Unified smart search across direct mirrors and VPN-protected indexers
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs font-mono-tech text-cyan-600 dark:text-[#00F2FE]">
          {isSearching && pendingSourcesCount > 0 ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-500/12 dark:bg-[#00F2FE]/12 border border-cyan-500/35 dark:border-[#00F2FE]/35">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>
                {evaluatedResults.length > 0
                  ? `${evaluatedResults.length} found · Searching ${pendingSourcesCount} more source${pendingSourcesCount === 1 ? '' : 's'}...`
                  : `Searching ${pendingSourcesCount} source${pendingSourcesCount === 1 ? '' : 's'}...`}
              </span>
            </span>
          ) : isSearching ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-500/12 dark:bg-[#00F2FE]/12 border border-cyan-500/35 dark:border-[#00F2FE]/35">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>Searching live sources...</span>
            </span>
          ) : (
            <span>{evaluatedResults.length} live matches</span>
          )}
        </div>
      </div>

      {/* Primary Search Input */}
      <div className="space-y-2.5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSearchCatalog?.(query, kindFilter, false, browseSourceId);
          }}
          className="relative"
        >
          {isSearching ? (
            <Loader2 className="w-4 h-4 text-cyan-500 dark:text-[#00F2FE] animate-spin absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          ) : (
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          )}
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search any book, manga, audiobook, or author..."
            aria-label="Search any book, manga, audiobook, or author"
            className="w-full min-h-[50px] pl-10 pr-10 rounded-2xl glass-panel-elevated text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00F2FE] transition-colors"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </form>

        {/* Default "All Active Sources (Smart Auto)" Compact Summary Bar */}
        <section className="glass-panel rounded-2xl overflow-hidden">
          <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Zap className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE] shrink-0" />
              <span className="text-xs sm:text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                Smart Search
              </span>
              <span className="text-slate-400 dark:text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className="text-xs font-mono-tech font-semibold text-emerald-600 dark:text-[#00E676] whitespace-nowrap">
                {activeCount} Active Sources
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setFilterOpen((prev) => !prev)}
                aria-expanded={filterOpen}
                className={`min-h-[36px] px-3 py-1 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                  filterOpen
                    ? 'bg-cyan-500/18 border-cyan-500/70 text-cyan-700 dark:text-[#00F2FE]'
                    : 'bg-white/65 dark:bg-[#141935]/90 border-slate-200 dark:border-[#2D3359] text-slate-700 dark:text-slate-200 hover:border-cyan-500/60'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Filter</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-200 ${
                    filterOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <button
                type="button"
                onClick={onManageSources}
                className="min-h-[36px] px-3 py-1 rounded-xl border border-violet-500/45 bg-violet-500/10 text-violet-700 dark:text-[#D8B4FE] hover:bg-violet-500/20 text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Manage Sources</span>
              </button>
            </div>
          </div>

          {/* On-Demand Expandable Source Filter Panel (Mode-Adaptive Order + Nested Secondary Tier) */}
          {filterOpen && (
            <div className="px-3.5 pb-3.5 pt-3 border-t border-slate-200/75 dark:border-[#22263F] space-y-3">
              {isConnected ? renderServerSourceGrid() : renderDirectSourceGrid()}

              <div className="pt-2 border-t border-slate-200/70 dark:border-[#22263F]">
                <button
                  type="button"
                  onClick={() => setSecondaryOpen((prev) => !prev)}
                  aria-expanded={secondaryOpen}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-slate-100/70 dark:bg-[#0D1124]/80 border border-slate-200/80 dark:border-[#22263F] hover:border-slate-300 dark:hover:border-[#343B66] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {isConnected ? (
                      <Smartphone className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00F2FE] shrink-0" />
                    ) : (
                      <Server className="w-3.5 h-3.5 text-violet-600 dark:text-[#C084FC] shrink-0" />
                    )}
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                      {isConnected
                        ? 'On-Device Direct Sources'
                        : 'Server-Powered Sources'}
                    </span>
                  </span>
                  <span className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-[11px] font-mono-tech whitespace-nowrap ${
                        isConnected
                          ? 'text-cyan-700 dark:text-[#00F2FE]'
                          : 'text-violet-600 dark:text-[#C084FC]'
                      }`}
                    >
                      {isConnected
                        ? `${activeDirectCount}/${directSources.length} active`
                        : `${serverSources.length} · Server Required`}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-500 dark:text-slate-400 transition-transform duration-200 ${
                        secondaryOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </span>
                </button>

                {secondaryOpen && (
                  <div className="pt-3">
                    {isConnected
                      ? renderDirectSourceGrid()
                      : renderServerSourceGrid()}
                  </div>
                )}
              </div>

              {/* Optional Secondary Filter: Browse by Single Source */}
              <div className="pt-2 border-t border-slate-200/70 dark:border-[#22263F] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono-tech font-semibold text-slate-500 dark:text-slate-400">
                    Browse by Source (Optional Direct Catalog)
                  </span>
                  {browseSourceId && (
                    <button
                      type="button"
                      onClick={() => setBrowseSourceId(undefined)}
                      className="text-[11px] font-mono-tech text-cyan-600 dark:text-[#00F2FE] hover:underline cursor-pointer"
                    >
                      Back to Smart Catalog
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  <button
                    type="button"
                    onClick={() => setBrowseSourceId(undefined)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border whitespace-nowrap shrink-0 cursor-pointer ${
                      !browseSourceId
                        ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-700 dark:text-[#00F2FE]'
                        : 'bg-white/50 dark:bg-[#101428]/70 border-slate-200 dark:border-[#22263F] text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Smart Catalog (Default)
                  </button>
                  {sources
                    .filter((s) => s.enabled && (s.tier === 'direct' || isConnected))
                    .map((src) => (
                      <button
                        key={src.id}
                        type="button"
                        onClick={() => setBrowseSourceId(src.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border whitespace-nowrap shrink-0 cursor-pointer ${
                          browseSourceId === src.id
                            ? 'bg-violet-500/18 border-violet-500/60 text-violet-700 dark:text-[#D8B4FE]'
                            : 'bg-white/50 dark:bg-[#101428]/70 border-slate-200 dark:border-[#22263F] text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {src.name}
                      </button>
                    ))}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Media Type Filter Tabs */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {FILTER_OPTIONS.map((opt) => {
            const active = kindFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setKindFilter(opt.id)}
                className={`min-h-[38px] px-4 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer border ${
                  active
                    ? 'bg-cyan-500/15 dark:bg-[#00F2FE]/15 text-cyan-700 dark:text-[#00F2FE] border-cyan-500/70 dark:border-[#00F2FE]/70 shadow-[0_0_12px_rgba(0,242,254,0.18)]'
                    : 'bg-white/60 dark:bg-[#12162B]/80 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-[#22263F] hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* Live Per-Source Telemetry & Error Strip */}
        {searchStatuses.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {searchStatuses.map((st) => {
              const isErr = st.status === 'error';
              const isPending = st.status === 'searching';
              return (
                <span
                  key={st.sourceId}
                  title={
                    isPending
                      ? 'Searching...'
                      : isErr
                        ? st.error || 'Source offline'
                        : `${st.count} results (${st.latencyMs}ms)`
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-mono-tech whitespace-nowrap shrink-0 border ${
                    isPending
                      ? 'bg-cyan-500/10 border-cyan-500/35 text-cyan-700 dark:text-[#00F2FE]'
                      : isErr
                        ? 'bg-amber-500/12 border-amber-500/45 text-amber-700 dark:text-amber-300'
                        : st.count > 0
                          ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-[#00E676]'
                          : 'bg-slate-200/60 dark:bg-[#12162B]/70 border-slate-300/70 dark:border-[#22263F] text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      isPending
                        ? 'bg-cyan-400 animate-pulse'
                        : isErr
                          ? 'bg-amber-400'
                          : st.count > 0
                            ? 'bg-[#00E676]'
                            : 'bg-slate-400'
                    }`}
                  />
                  <span className="font-semibold">{st.sourceName}</span>
                  <span>
                    {isPending
                      ? '· Searching...'
                      : isErr
                        ? `· Offline${st.error ? ` (${st.error})` : ''}`
                        : `· ${st.count}`}
                  </span>
                </span>
              );
            })}
            {failedSources.length > 0 && onSearchCatalog && (
              <button
                type="button"
                onClick={() => onSearchCatalog(query, kindFilter, true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-mono-tech font-semibold border border-cyan-500/45 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Retry</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Loading Skeleton State */}
      {isLoading || (isSearching && catalog.length === 0) ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5" aria-busy="true">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="glass-panel rounded-2xl p-4 h-52 animate-pulse flex flex-col justify-between"
            >
              <div className="flex gap-3.5">
                <div className="w-[68px] h-[98px] rounded-xl bg-slate-300/40 dark:bg-[#1E2447]" />
                <div className="flex-1 space-y-2.5 pt-1">
                  <div className="h-4 w-3/4 rounded bg-slate-300/40 dark:bg-[#1E2447]" />
                  <div className="h-3 w-1/2 rounded bg-slate-300/30 dark:bg-[#1E2447]" />
                  <div className="h-3 w-2/3 rounded bg-slate-300/30 dark:bg-[#1E2447]" />
                </div>
              </div>
              <div className="h-10 w-full rounded-xl bg-slate-300/30 dark:bg-[#1E2447]" />
            </div>
          ))}
        </div>
      ) : evaluatedResults.length === 0 ? (
        <div className="glass-panel rounded-2xl p-8 text-center space-y-3">
          {failedSources.length > 0 && failedSources.length === searchStatuses.length ? (
            <>
              <AlertTriangle className="w-7 h-7 text-amber-400 mx-auto" />
              <p className="text-base font-semibold text-slate-900 dark:text-white">
                Search sources are currently unreachable
              </p>
              <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {failedSources
                  .map((s) => `${s.sourceName}: ${s.error || 'Offline'}`)
                  .join(' · ')}
              </p>
            </>
          ) : (
            <>
              <p className="text-base font-semibold text-slate-900 dark:text-white">
                No matching live releases found
              </p>
              <p className="text-sm text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                {activeCount === 0
                  ? 'All search sources are disabled. Enable one or more sources to run live search.'
                  : query.trim()
                  ? `No enabled source returned matches for "${query.trim()}". Try another keyword or add more 1-tap sources in Settings.`
                  : 'Try another keyword or enable additional standalone sources.'}
              </p>
            </>
          )}
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-[#2D3359] text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Clear Query
              </button>
            )}
            {onSearchCatalog && (
              <button
                type="button"
                onClick={() => onSearchCatalog(query, kindFilter, true)}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-cyan-500/50 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry Live Search</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setKindFilter('all');
                onSelectAllSourcesByTier('direct', true);
                if (isConnected) {
                  onSelectAllSourcesByTier('server', true);
                }
              }}
              className="min-h-[40px] px-4 py-2 rounded-xl grad-cyan text-slate-950 text-xs font-bold cursor-pointer"
            >
              Enable All Sources
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start">
          {evaluatedResults.map(({ item, evaluation }) => {
            const status = getItemState(item);
            const {
              bestRelease,
              bestSourceId,
              visibleBreakdowns,
              routedTarget,
              requiresServerConnect,
              reasonSummary,
            } = evaluation;
            const isSeries = item.kind === 'series' || Boolean(item.isSeriesGroup);
            const isAudio = item.kind === 'audiobook';
            const mediaMeta = getMediaTypeMeta(item);
            const MediaIcon = mediaMeta.icon;
            const drawerOpen = !!expandedCards[item.id];

            // Compute live count badge (including lazily fetched MangaDex chapters)
            const lazyMd = item.mangadexMangaId ? lazyMangaMap[item.mangadexMangaId] : undefined;
            const totalCountBadge =
              lazyMd && !lazyMd.loading && lazyMd.total > 0
                ? lazyMd.countLabel
                : item.totalCountLabel;
            const matchedSourceCount = visibleBreakdowns.length;

            const smartButtonClass = requiresServerConnect
              ? 'border border-violet-500/60 bg-violet-500/12 text-violet-700 dark:text-[#D8B4FE] hover:bg-violet-500/20'
              : routedTarget === 'server'
              ? isAudio
                ? 'grad-emerald text-slate-950 shadow-[0_6px_22px_rgba(0,230,118,0.28)]'
                : 'grad-violet text-white shadow-[0_6px_22px_rgba(127,0,255,0.34)]'
              : 'grad-cyan text-slate-950 shadow-[0_6px_22px_rgba(0,242,254,0.25)]';

            return (
              <article
                key={item.id}
                className={`glass-panel rounded-2xl p-4 flex flex-col justify-between gap-3 transition-colors ${
                  requiresServerConnect
                    ? 'border-violet-500/30 dark:border-violet-500/30'
                    : isSeries
                    ? 'hover:border-violet-500/70 dark:hover:border-[#A855F7]/70'
                    : isAudio
                    ? 'hover:border-emerald-500/70 dark:hover:border-[#00E676]/70'
                    : 'hover:border-cyan-500/70 dark:hover:border-[#00F2FE]/70'
                }`}
              >
                {/* Header: Tappable Summary (Cover + Title + Series/Count/Source Pills) */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedDetailItem(item)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedDetailItem(item);
                    }
                  }}
                  className="flex gap-3.5 text-left cursor-pointer group"
                >
                  <BookCover
                    theme={item.coverTheme}
                    title={item.title}
                    author={item.author}
                    imageUrl={item.coverImageUrl}
                    kind={item.kind}
                    enableFallbackLookup
                    compact
                    className="w-[72px] h-[104px] rounded-xl shrink-0 border border-white/15 shadow-lg"
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white leading-snug group-hover:text-cyan-600 dark:group-hover:text-[#00F2FE] transition-colors">
                        {item.title}
                      </h3>
                      {isSeries ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-mono-tech font-bold whitespace-nowrap shrink-0 mt-0.5 bg-violet-500/18 dark:bg-[#A855F7]/20 text-violet-700 dark:text-[#E9D5FF] border-violet-500/50 dark:border-[#A855F7]/60 shadow-[0_0_12px_rgba(168,85,247,0.35)]">
                          <Layers className="w-3 h-3 shrink-0" />
                          <span>Series</span>
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-mono-tech font-semibold whitespace-nowrap shrink-0 mt-0.5 ${mediaMeta.className}`}
                        >
                          <MediaIcon className="w-3 h-3 shrink-0" />
                          <span>{mediaMeta.label}</span>
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                      {item.author}
                    </p>

                    {/* Count Badge + Multi-Source Availability Pill */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {totalCountBadge && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono-tech font-bold bg-cyan-500/12 dark:bg-[#00F2FE]/12 text-cyan-700 dark:text-[#00F2FE] border border-cyan-500/35 dark:border-[#00F2FE]/35">
                          {totalCountBadge}
                        </span>
                      )}
                      {item.isCatalogOnly ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono-tech font-semibold border bg-cyan-500/10 dark:bg-[#00F2FE]/10 text-cyan-700 dark:text-[#00F2FE] border-cyan-500/35">
                          {item.sourceName}
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono-tech font-semibold border ${
                            matchedSourceCount > 1
                              ? 'bg-emerald-500/12 dark:bg-[#00E676]/12 text-emerald-700 dark:text-[#00E676] border-emerald-500/35 dark:border-[#00E676]/35'
                              : 'bg-slate-200/70 dark:bg-[#161B36] text-slate-600 dark:text-slate-300 border-slate-300/70 dark:border-[#2D3359]'
                          }`}
                        >
                          {matchedSourceCount > 1
                            ? `Available on ${matchedSourceCount} Sources`
                            : '1 Source'}
                        </span>
                      )}
                      <span className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                        {item.isCatalogOnly
                          ? item.status || (item.year > 0 ? String(item.year) : '')
                          : (
                            <>
                              {bestRelease.format}
                              {bestRelease.durationLabel
                                ? ` · ${bestRelease.durationLabel}`
                                : bestRelease.sizeLabel && !totalCountBadge
                                  ? ` · ${bestRelease.sizeLabel}`
                                  : ''}
                              {item.year > 0 ? ` · ${item.year}` : ''}
                            </>
                          )}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                      {item.synopsis}
                    </p>
                  </div>
                </div>

                {item.isCatalogOnly ? (
                  <button
                    type="button"
                    onClick={() => setSelectedDetailItem(item)}
                    className={`w-full min-h-[42px] px-4 py-2 rounded-xl text-xs sm:text-[13px] font-bold flex items-center justify-center gap-2 cursor-pointer active:scale-[0.985] transition-transform ${
                      isSeries
                        ? 'grad-violet text-white shadow-[0_6px_20px_rgba(127,0,255,0.28)]'
                        : 'grad-cyan text-slate-950 shadow-[0_6px_20px_rgba(0,242,254,0.22)]'
                    }`}
                  >
                    <Zap className="w-4 h-4" />
                    <span>
                      {isSeries
                        ? `Find Sources (${item.seriesBooks?.length ?? item.bestItemCount ?? ''} Books)`
                        : item.kind === 'manga'
                          ? 'View Platforms & Chapters'
                          : 'Find Sources & Formats'}
                    </span>
                  </button>
                ) : (
                  <>
                {/* Smart Pick Attribution Strip */}
                <div
                  className={`px-3 py-2 rounded-xl border flex items-center gap-2 text-[11px] font-mono-tech ${
                    requiresServerConnect
                      ? 'bg-violet-500/10 border-violet-500/35 text-violet-700 dark:text-[#D8B4FE]'
                      : bestRelease.sourceTier === 'server'
                      ? 'bg-violet-500/10 dark:bg-[#1B1438]/90 border-violet-500/40 text-violet-700 dark:text-[#D8B4FE]'
                      : 'bg-cyan-500/10 dark:bg-[#0E1E38]/85 border-cyan-500/35 text-cyan-700 dark:text-[#00F2FE]'
                  }`}
                >
                  <Star className="w-3.5 h-3.5 fill-current shrink-0" />
                  <span className="font-semibold shrink-0">Smart Pick</span>
                  <span className="opacity-50 shrink-0">·</span>
                  <span className="truncate">{reasonSummary}</span>
                </div>

                {/* Primary Actions: Read/Listen Now + Download + Add (Series) to Library */}
                <div className="space-y-2">
                  {status.state === 'queued' ? (
                    <button
                      type="button"
                      onClick={() => onNavigateTab('settings:queue')}
                      className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-violet-500/60 dark:border-[#A855F7]/60 bg-violet-500/12 text-violet-700 dark:text-[#D8B4FE] text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer hover:bg-violet-500/20 transition-colors"
                    >
                      <Clock className="w-4 h-4" />
                      <span>
                        In Queue ({Math.round(status.queueItem.progress)}%) · View Transfers
                      </span>
                    </button>
                  ) : (
                    <div className="space-y-2">
                      {/* Row 1: Read Now / Listen Now + Download */}
                      <div className="flex items-center gap-2">
                        {onStreamItem && (
                          <button
                            type="button"
                            onClick={() => {
                              if (requiresServerConnect) {
                                onOpenConnectModal();
                              } else {
                                onStreamItem(item, bestRelease);
                              }
                            }}
                            className={`flex-1 min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs sm:text-[13px] font-bold flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.985] transition-transform ${
                              requiresServerConnect
                                ? 'border border-violet-500/60 bg-violet-500/12 text-violet-700 dark:text-[#D8B4FE] hover:bg-violet-500/20'
                                : isAudio
                                ? 'grad-emerald text-slate-950 shadow-[0_6px_22px_rgba(0,230,118,0.28)]'
                                : item.kind === 'manga'
                                ? 'grad-violet text-white shadow-[0_6px_22px_rgba(127,0,255,0.34)]'
                                : 'grad-cyan text-slate-950 shadow-[0_6px_22px_rgba(0,242,254,0.25)]'
                            }`}
                          >
                            {requiresServerConnect ? (
                              <>
                                <Lock className="w-4 h-4" />
                                <span>Connect Server</span>
                              </>
                            ) : isAudio ? (
                              <>
                                <Play className="w-4 h-4 fill-current" />
                                <span>Listen Now</span>
                              </>
                            ) : (
                              <>
                                <BookOpen className="w-4 h-4" />
                                <span>Read Now</span>
                              </>
                            )}
                          </button>
                        )}

                        <button
                          type="button"
                          title={
                            requiresServerConnect
                              ? 'Connect Power of Simple Home Server to download'
                              : `Download to ${routedTarget === 'server' ? 'Home Server' : 'Device'}`
                          }
                          onClick={() => {
                            if (requiresServerConnect) {
                              onOpenConnectModal();
                            } else {
                              onDownloadItem(item, routedTarget, bestRelease);
                            }
                          }}
                          className={`min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.985] transition-transform shrink-0 ${
                            onStreamItem
                              ? 'border border-cyan-500/55 bg-cyan-500/12 text-cyan-700 dark:text-[#00F2FE] hover:bg-cyan-500/22'
                              : `w-full ${smartButtonClass}`
                          }`}
                        >
                          <Download className="w-4 h-4" />
                          <span>{onStreamItem ? 'Download' : 'Smart Download'}</span>
                        </button>
                      </div>

                      {/* Row 2: Add to Library / Add Series to Library (or In Library) */}
                      {status.state === 'library' ? (
                        <button
                          type="button"
                          onClick={() => onNavigateTab('library')}
                          className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-emerald-500/50 dark:border-[#00E676]/50 bg-emerald-500/10 text-emerald-700 dark:text-[#00E676] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer hover:bg-emerald-500/20 transition-colors"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>In Library · View Shelf</span>
                        </button>
                      ) : (onAddSeriesToLibrary && isSeries) || onAddToLibrary ? (
                        <button
                          type="button"
                          onClick={() => {
                            const bestBd = visibleBreakdowns.find((b) => b.sourceId === bestSourceId) ?? visibleBreakdowns[0];
                            const bdLazy = bestBd?.mangadexMangaId ? lazyMangaMap[bestBd.mangadexMangaId] : undefined;
                            const seriesEntries =
                              bdLazy && !bdLazy.loading && bdLazy.items.length > 1
                                ? bdLazy.items
                                : bestBd && bestBd.items.length > 1
                                ? bestBd.items
                                : [];
                            if (isSeries && seriesEntries.length > 1 && onAddSeriesToLibrary) {
                              onAddSeriesToLibrary(
                                seriesEntries.map((ci) => ({ item: ci.discoverItem, release: ci.release })),
                                item.title
                              );
                            } else {
                              onAddToLibrary?.(item, bestRelease);
                            }
                          }}
                          className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-violet-500/45 bg-violet-500/10 text-violet-700 dark:text-[#D8B4FE] hover:bg-violet-500/20 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <BookmarkPlus className="w-3.5 h-3.5" />
                          <span>{isSeries ? 'Add Series to Library' : 'Add to Library'}</span>
                        </button>
                      ) : null}
                    </div>
                  )}

                  {/* Expandable "Compare Sources (N) v" Drawer Trigger */}
                  <button
                    type="button"
                    onClick={() => toggleCardDrawer(item, visibleBreakdowns)}
                    aria-expanded={drawerOpen}
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-100/70 dark:bg-[#0D1124]/80 border border-slate-200/80 dark:border-[#22263F] hover:border-slate-300 dark:hover:border-[#343B66] flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                  >
                    <span>
                      {matchedSourceCount > 1
                        ? `Compare Sources (${matchedSourceCount})`
                        : `Sources & Coverage (${matchedSourceCount})`}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                        drawerOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {/* Per-Source Coverage Breakdown Drawer */}
                  {drawerOpen && (
                    <div className="space-y-2 pt-1">
                      {visibleBreakdowns.map((bd) => {
                        const isBestSource = bd.sourceId === bestSourceId;
                        const lockedSource = !isConnected && bd.sourceTier === 'server';
                        const rowKey = `${item.id}::${bd.sourceId}`;
                        const rowExpanded = !!expandedSourceRows[rowKey];
                        const bdLazyMd = bd.mangadexMangaId
                          ? lazyMangaMap[bd.mangadexMangaId]
                          : undefined;
                        const effectiveItems =
                          bdLazyMd && !bdLazyMd.loading && bdLazyMd.items.length > 0
                            ? bdLazyMd.items
                            : bd.items;
                        const effectiveCoverageLabel = bdLazyMd
                          ? bdLazyMd.coverageLabel
                          : bd.coverageLabel;
                        const isMultiItem = effectiveItems.length > 1;
                        const sourceTarget: QueueOrigin =
                          bd.sourceTier === 'server' ? 'server' : 'device';

                        return (
                          <div
                            key={rowKey}
                            className={`rounded-xl border overflow-hidden ${
                              isBestSource
                                ? 'bg-cyan-500/[0.06] dark:bg-[#141D3D]/90 border-cyan-500/45 dark:border-[#00F2FE]/40'
                                : 'bg-white/60 dark:bg-[#0C1023]/90 border-slate-200/80 dark:border-[#22263F]'
                            }`}
                          >
                            {/* Source Summary Row */}
                            <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => toggleSourceRow(rowKey, item, bd)}
                                aria-expanded={rowExpanded}
                                className="min-w-0 flex-1 text-left cursor-pointer group/src"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs font-bold text-slate-900 dark:text-white truncate group-hover/src:text-cyan-600 dark:group-hover/src:text-[#00F2FE]">
                                    {bd.sourceName}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tech font-semibold border ${
                                      bd.protocolBadge === 'VPN Torrent' ||
                                      bd.protocolBadge === 'Home Server'
                                        ? 'bg-violet-500/12 border-violet-500/35 text-violet-700 dark:text-[#D8B4FE]'
                                        : bd.protocolBadge === 'OPDS'
                                          ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-700 dark:text-[#00E676]'
                                          : 'bg-cyan-500/10 border-cyan-500/35 text-cyan-700 dark:text-[#00F2FE]'
                                    }`}
                                  >
                                    {bd.protocolBadge}
                                  </span>
                                  {isBestSource && (
                                    <span className="text-[10px] font-mono-tech font-semibold text-cyan-600 dark:text-[#00F2FE]">
                                      ★ Smart Pick
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5 text-[11px] font-mono-tech text-slate-600 dark:text-slate-300 mt-1">
                                  {bdLazyMd?.loading ? (
                                    <span className="inline-flex items-center gap-1 text-cyan-600 dark:text-[#00F2FE]">
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                      <span>Loading chapters...</span>
                                    </span>
                                  ) : (
                                    <span>{effectiveCoverageLabel}</span>
                                  )}
                                  <span className="text-slate-400">·</span>
                                  <span className="text-slate-500 dark:text-slate-400">
                                    {bd.bestFormat}
                                  </span>
                                  <ChevronDown
                                    className={`w-3.5 h-3.5 text-slate-400 ml-0.5 transition-transform duration-150 ${
                                      rowExpanded ? 'rotate-180' : ''
                                    }`}
                                  />
                                </div>
                              </button>

                              {/* One-Tap Download Series / Download Button */}
                              <button
                                type="button"
                                onClick={() => {
                                  if (lockedSource) {
                                    onOpenConnectModal();
                                    return;
                                  }
                                  if (isMultiItem && onDownloadSeries) {
                                    onDownloadSeries(
                                      effectiveItems.map((ci) => ({
                                        item: ci.discoverItem,
                                        release: ci.release,
                                      })),
                                      sourceTarget,
                                      item.title
                                    );
                                  } else if (effectiveItems[0]) {
                                    onDownloadItem(
                                      effectiveItems[0].discoverItem,
                                      sourceTarget,
                                      effectiveItems[0].release
                                    );
                                  }
                                }}
                                className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                                  lockedSource
                                    ? 'border border-violet-500/50 bg-violet-500/12 text-violet-700 dark:text-[#D8B4FE]'
                                    : bd.sourceTier === 'server'
                                      ? 'border border-violet-500/55 bg-violet-500/15 text-violet-700 dark:text-[#D8B4FE] hover:bg-violet-500/25'
                                      : 'border border-cyan-500/55 bg-cyan-500/12 text-cyan-700 dark:text-[#00F2FE] hover:bg-cyan-500/22'
                                }`}
                              >
                                {lockedSource ? (
                                  <>
                                    <Lock className="w-3 h-3" />
                                    <span>Connect</span>
                                  </>
                                ) : (
                                  <>
                                    <Download className="w-3 h-3" />
                                    <span>{isMultiItem ? 'Download Series' : 'Download'}</span>
                                  </>
                                )}
                              </button>
                            </div>

                            {/* Expandable Per-Source Books / Volumes / Chapters List */}
                            {rowExpanded && (
                              <div className="border-t border-slate-200/70 dark:border-[#22263F] bg-slate-50/70 dark:bg-[#080B19]/80 divide-y divide-slate-200/60 dark:divide-[#1B203A] max-h-60 overflow-y-auto">
                                {bdLazyMd?.loading ? (
                                  <div className="px-3 py-3 text-xs font-mono-tech text-slate-500 dark:text-slate-400 flex items-center gap-2">
                                    <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-500" />
                                    <span>Fetching chapter list from {bd.sourceName}...</span>
                                  </div>
                                ) : effectiveItems.length === 0 ? (
                                  <div className="px-3 py-3 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
                                    <span>
                                      {bdLazyMd?.error
                                        ? bdLazyMd.error
                                        : bdLazyMd?.coverageLabel || 'No downloadable items listed for this source.'}
                                    </span>
                                    {bd.mangadexMangaId && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          loadMangaDexChaptersLazy(
                                            item,
                                            bd.mangadexMangaId!,
                                            bd.sourceName,
                                            true
                                          )
                                        }
                                        className="px-2.5 py-1 rounded-lg border border-cyan-500/45 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] text-[11px] font-semibold cursor-pointer shrink-0"
                                      >
                                        Retry
                                      </button>
                                    )}
                                  </div>
                                ) : (
                                  effectiveItems.map((ci) => {
                                    const ciState = getItemState(ci.discoverItem);
                                    return (
                                      <div
                                        key={ci.id}
                                        className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                                      >
                                        <div className="min-w-0 flex-1">
                                          <div className="flex items-center gap-1.5 min-w-0">
                                            {ci.numberLabel && (
                                              <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-[#192040] text-[10px] font-mono-tech font-bold text-slate-700 dark:text-cyan-300 shrink-0">
                                                {ci.numberLabel}
                                              </span>
                                            )}
                                            <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                                              {ci.title}
                                            </span>
                                          </div>
                                          <div className="flex items-center gap-1.5 text-[10px] font-mono-tech text-slate-500 dark:text-slate-400 mt-0.5">
                                            <span className="font-semibold text-slate-700 dark:text-slate-300">
                                              {ci.format}
                                            </span>
                                            {ci.sizeLabel && (
                                              <>
                                                <span>·</span>
                                                <span>{ci.sizeLabel}</span>
                                              </>
                                            )}
                                            {ci.durationLabel && (
                                              <>
                                                <span>·</span>
                                                <span>{ci.durationLabel}</span>
                                              </>
                                            )}
                                          </div>
                                        </div>

                                        {ciState.state === 'library' ? (
                                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-mono-tech font-semibold text-emerald-700 dark:text-[#00E676] bg-emerald-500/10 border border-emerald-500/35 shrink-0">
                                            <Check className="w-3 h-3" />
                                            <span>Saved</span>
                                          </span>
                                        ) : ciState.state === 'queued' ? (
                                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-mono-tech font-semibold text-violet-700 dark:text-[#D8B4FE] bg-violet-500/10 border border-violet-500/35 shrink-0">
                                            <Clock className="w-3 h-3" />
                                            <span>Queued</span>
                                          </span>
                                        ) : (
                                          <div className="flex items-center gap-1 shrink-0">
                                            {onStreamItem && !lockedSource && (
                                              <button
                                                type="button"
                                                title={
                                                  ci.discoverItem.kind === 'audiobook'
                                                    ? `Listen to ${ci.title}`
                                                    : `Read ${ci.title}`
                                                }
                                                onClick={() => onStreamItem(ci.discoverItem, ci.release)}
                                                className="min-w-[32px] min-h-[30px] px-2 rounded-lg border border-emerald-500/45 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-[#00E676] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                                              >
                                                {ci.discoverItem.kind === 'audiobook' ? (
                                                  <Play className="w-3.5 h-3.5 fill-current" />
                                                ) : (
                                                  <BookOpen className="w-3.5 h-3.5" />
                                                )}
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              title={`Download ${ci.title}`}
                                              onClick={() => {
                                                if (lockedSource) {
                                                  onOpenConnectModal();
                                                } else {
                                                  onDownloadItem(
                                                    ci.discoverItem,
                                                    sourceTarget,
                                                    ci.release
                                                  );
                                                }
                                              }}
                                              className="min-w-[32px] min-h-[30px] px-2 rounded-lg border border-cyan-500/45 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-700 dark:text-[#00F2FE] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                                            >
                                              <Download className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                  </>
                )}
              </article>
            );
          })}
        </div>

        {/* Pagination: Load More Live Results */}
        {hasMore && onLoadMore && (
          <div className="flex justify-center pt-1">
            <button
              type="button"
              disabled={isLoadingMore}
              onClick={onLoadMore}
              className="min-h-[44px] px-6 py-2.5 rounded-xl glass-panel-elevated border border-cyan-500/50 text-xs font-bold text-cyan-700 dark:text-[#00F2FE] hover:bg-cyan-500/12 flex items-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
            >
              {isLoadingMore ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading more live results...</span>
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  <span>Load More Results</span>
                </>
              )}
            </button>
          </div>
        )}
        </div>
      )}

      <SeriesDetailModal
        item={selectedDetailItem}
        connectionMode={connectionMode}
        sources={sources}
        smartRouting={smartRouting}
        queue={queue}
        library={library}
        onClose={() => setSelectedDetailItem(null)}
        onDownloadItem={onDownloadItem}
        onDownloadSeries={onDownloadSeries}
        onStreamItem={onStreamItem}
        onAddToLibrary={onAddToLibrary}
        onAddSeriesToLibrary={onAddSeriesToLibrary}
        onOpenConnectModal={onOpenConnectModal}
      />
    </div>
  );
};
