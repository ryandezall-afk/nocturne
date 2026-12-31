import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  Filter,
  Layers,
  Loader2,
  Lock,
  Play,
  Server,
  Shield,
  Star,
  X,
  Zap,
} from 'lucide-react';
import type {
  BookSourceMatch,
  ChapterItemClassification,
  ConnectionMode,
  DiscoverItem,
  LibraryBook,
  QueueItem,
  QueueOrigin,
  ResolvedSourceEntry,
  SearchSource,
  SeriesChapterEntry,
  SmartRoutingRules,
  SourceDiagnosticBadge,
  SourceReleaseOption,
  SourceResolutionSnapshot,
} from '../types/nocturne';
import { normalizeKey } from '../services/searchGrouping';
import {
  applyOfficialSeriesMetadata,
  enrichBookSeriesMetadata,
} from '../services/seriesMetadata';
import {
  buildSmartImportedLibraryBook,
  detectMissingChapters,
  smartCompleteSeriesChapters,
  sortSeriesChaptersNaturally,
  sourceEntryToSeriesChapters,
  type MissingChaptersReport,
} from '../services/seriesCompletion';
import { evaluateResolvedSources, isServerDownloadBackend } from '../services/smartPick';
import { getServerChapterRequest } from '../services/serverChapterRequests';
import { resolveSourcesForItem } from '../services/sourceResolver';
import { BookCover } from './BookCover';
import { MissingChaptersModal } from './MissingChaptersModal';

function getDiagnosticBadgeClass(tone: SourceDiagnosticBadge['tone']): string {
  switch (tone) {
    case 'positive':
      return 'bg-emerald-500/12 dark:bg-[#00E676]/12 text-emerald-700 dark:text-[#00E676] border-emerald-500/35';
    case 'warning':
      return 'bg-amber-500/12 dark:bg-amber-400/12 text-amber-700 dark:text-amber-300 border-amber-500/40';
    case 'danger':
      return 'bg-rose-500/12 dark:bg-rose-400/15 text-rose-700 dark:text-rose-300 border-rose-500/40';
    default:
      return 'bg-slate-200/70 dark:bg-[#192040] text-slate-700 dark:text-slate-300 border-slate-300/70 dark:border-[#2C3560]';
  }
}

function getChapterRoleBadgeClass(role: ChapterItemClassification['role'], skipRecommended: boolean): string {
  switch (role) {
    case 'main':
      return 'bg-emerald-500/10 text-emerald-700 dark:text-[#00E676] border-emerald-500/35';
    case 'split-part':
      return skipRecommended
        ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/35'
        : 'bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] border-cyan-500/35';
    case 'duplicate':
      return 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/40';
    case 'extra':
      return 'bg-violet-500/12 text-violet-700 dark:text-[#D8B4FE] border-violet-500/40';
    case 'spinoff':
      return 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/40';
  }
}

function getServerDownloadActionLabel(sourceId: string): string {
  if (sourceId === 'shelfmark-server') return 'Send to Shelfmark';
  if (sourceId === 'suwayomi-server') return 'Send to Suwayomi';
  if (sourceId === 'readarr-server') return 'Send to Readarr';
  return 'Queue on Server';
}

function getServerOffloadedStatusLabel(sourceId: string): string {
  if (sourceId === 'shelfmark-server') return 'Sent to Shelfmark';
  if (sourceId === 'suwayomi-server') return 'Sent to Suwayomi';
  if (sourceId === 'readarr-server') return 'Sent to Readarr';
  return 'Queued on Server';
}

interface SeriesDetailModalProps {
  item: DiscoverItem | null;
  connectionMode: ConnectionMode;
  sources: SearchSource[];
  smartRouting: SmartRoutingRules;
  preferServerDownloaders?: boolean;
  queue: QueueItem[];
  library: LibraryBook[];
  onClose: () => void;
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
  onSmartImportSeries?: (
    item: DiscoverItem,
    cachedSnapshot?: SourceResolutionSnapshot
  ) => Promise<void>;
  onAddSmartImportedBook?: (book: LibraryBook, summaryToast?: string) => void;
  onOpenConnectModal: () => void;
}

export const SeriesDetailModal: React.FC<SeriesDetailModalProps> = ({
  item,
  connectionMode,
  sources,
  smartRouting,
  preferServerDownloaders,
  queue,
  library,
  onClose,
  onDownloadItem,
  onDownloadSeries,
  onStreamItem,
  onAddToLibrary,
  onAddSeriesToLibrary,
  onSmartImportSeries,
  onAddSmartImportedBook,
  onOpenConnectModal,
}) => {
  const isConnected = connectionMode === 'connected';
  const [snapshot, setSnapshot] = useState<SourceResolutionSnapshot | null>(null);
  const [enrichedItem, setEnrichedItem] = useState<DiscoverItem | null>(item);
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [expandedBookKey, setExpandedBookKey] = useState<string | null>(null);
  const [showUnavailable, setShowUnavailable] = useState(false);
  const [hideBloat, setHideBloat] = useState(false);
  const [isSmartImporting, setIsSmartImporting] = useState(false);
  const [sentServerSources, setSentServerSources] = useState<Record<string, string>>({});
  const [missingPromptState, setMissingPromptState] = useState<{
    open: boolean;
    report: MissingChaptersReport | null;
    primarySource: ResolvedSourceEntry | null;
    primaryChapters: SeriesChapterEntry[];
  }>({
    open: false,
    report: null,
    primarySource: null,
    primaryChapters: [],
  });

  const sourcesById = useMemo(
    () => new Map(sources.map((s) => [s.id, s])),
    [sources]
  );

  useEffect(() => {
    if (!item) {
      setSnapshot(null);
      setEnrichedItem(null);
      setSelectedSourceId(null);
      setExpandedBookKey(null);
      setShowUnavailable(false);
      setHideBloat(false);
      return;
    }

    const controller = new AbortController();
    setEnrichedItem(item);
    setSelectedSourceId(null);
    setShowUnavailable(false);
    setHideBloat(false);
    setSentServerSources({});
    if (item.seriesBooks && item.seriesBooks.length > 0) {
      setExpandedBookKey(normalizeKey(item.seriesBooks[0].title));
    } else {
      setExpandedBookKey(null);
    }

    // Non-blocking official book-series count enrichment (Wikidata / Hardcover / Open Library)
    void enrichBookSeriesMetadata(item, { signal: controller.signal }).then((meta) => {
      if (meta && !controller.signal.aborted) {
        setEnrichedItem((prev) => (prev ? applyOfficialSeriesMetadata(prev, meta) : prev));
      }
    });

    void resolveSourcesForItem(item, {
      sources,
      isServerConnected: isConnected,
      signal: controller.signal,
      onUpdate: (next) => {
        if (!controller.signal.aborted) {
          setSnapshot(next);
        }
      },
    });

    return () => {
      controller.abort();
    };
  }, [item, sources, isConnected]);

  const activeItem = enrichedItem ?? item;
  const resolvedSources = snapshot?.sources ?? [];

  const smartPickResult = useMemo(
    () =>
      activeItem
        ? evaluateResolvedSources(resolvedSources, {
            rules: smartRouting,
            isConnected,
            itemKind: activeItem.kind,
            item: activeItem,
            sourcesById,
            preferServerDownloaders,
          })
        : null,
    [activeItem, resolvedSources, smartRouting, isConnected, sourcesById, preferServerDownloaders]
  );

  const smartPick = smartPickResult?.winner ?? null;
  const displaySources = smartPickResult?.rankedSources ?? resolvedSources;

  // Auto-select Smart Pick source as soon as it appears, unless user picked another
  const activeSource: ResolvedSourceEntry | null = useMemo(() => {
    if (selectedSourceId) {
      const found = displaySources.find((s) => s.sourceId === selectedSourceId);
      if (found) return found;
    }
    return smartPick ?? displaySources[0] ?? null;
  }, [selectedSourceId, displaySources, smartPick]);

  if (!item || !activeItem) return null;

  const activeEvaluation = activeSource
    ? smartPickResult?.evaluationsBySourceId[activeSource.sourceId]
    : undefined;
  const activeSkippableCount = activeSource
    ? activeSource.items.filter(
        (ci) => activeEvaluation?.itemClassifications[ci.id]?.skipRecommended
      ).length
    : 0;
  const activeHasMessiness =
    activeSkippableCount > 0 || (activeEvaluation?.health.splitPartCount ?? 0) > 0;
  const displayedChapterItems = activeSource
    ? hideBloat
      ? activeSource.items.filter(
          (ci) => !activeEvaluation?.itemClassifications[ci.id]?.skipRecommended
        )
      : activeSource.items
    : [];

  const isChapterBased =
    activeItem.kind === 'manga' || Boolean(activeItem.isLightNovel);
  const isBookSeries =
    !isChapterBased && Boolean(activeItem.seriesBooks && activeItem.seriesBooks.length > 1);

  const isInLibrary = (title: string) =>
    library.some((b) => b.title.trim().toLowerCase() === title.trim().toLowerCase());
  const isInQueue = (title: string) =>
    queue.some(
      (q) =>
        q.status !== 'completed' &&
        q.title.trim().toLowerCase() === title.trim().toLowerCase()
    );

  const getTarget = (tier: 'direct' | 'server'): QueueOrigin =>
    tier === 'server' ? 'server' : 'device';

  const pickBestBookMatch = (matches: BookSourceMatch[]): BookSourceMatch | null => {
    if (matches.length === 0) return null;
    const preferServer =
      preferServerDownloaders !== undefined
        ? preferServerDownloaders
        : isConnected && smartRouting.connectedPreference === 'server-torrents';
    const sorted = [...matches].sort((a, b) => {
      let sa = 0;
      let sb = 0;
      if (a.format === smartRouting.preferredBookFormat || a.format === smartRouting.preferredAudioFormat) sa += 80;
      if (b.format === smartRouting.preferredBookFormat || b.format === smartRouting.preferredAudioFormat) sb += 80;
      if (preferServer) {
        if (a.sourceId === 'shelfmark-server') sa += 140;
        else if (a.sourceId === 'readarr-server') sa += 100;
        else if (a.sourceTier === 'server') sa += 50;
        if (b.sourceId === 'shelfmark-server') sb += 140;
        else if (b.sourceId === 'readarr-server') sb += 100;
        else if (b.sourceTier === 'server') sb += 50;
      } else {
        if (a.sourceTier === 'direct') sa += 80;
        if (b.sourceTier === 'direct') sb += 80;
      }
      return sb - sa;
    });
    return sorted[0];
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-3xl max-h-[92vh] flex flex-col glass-panel-elevated rounded-t-3xl sm:rounded-3xl border border-slate-300/60 dark:border-[#2D3359] overflow-hidden shadow-2xl">
        {/* Top Header Bar */}
        <div className="px-4 py-2.5 border-b border-slate-200/70 dark:border-[#22263F] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            {snapshot?.status === 'resolving' ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono-tech bg-cyan-500/12 dark:bg-[#00F2FE]/12 text-cyan-700 dark:text-[#00F2FE] border border-cyan-500/35">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>
                  {resolvedSources.length} active · Checking {snapshot.pendingSources} more...
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono-tech bg-emerald-500/12 dark:bg-[#00E676]/12 text-emerald-700 dark:text-[#00E676] border border-emerald-500/35">
                <CheckCircle2 className="w-3 h-3" />
                <span>
                  {resolvedSources.length > 0
                    ? `${resolvedSources.length} active source${resolvedSources.length === 1 ? '' : 's'}${
                        snapshot && snapshot.unavailableSources.length > 0
                          ? ` · ${snapshot.unavailableSources.length} without`
                          : ''
                      }`
                    : 'No active sources found'}
                </span>
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close detail view"
            className="min-w-[32px] min-h-[32px] rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-[#1E2447] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-3.5">
          {/* Compact Canonical Metadata Hero */}
          <div className="flex gap-3 items-start rounded-2xl p-3 bg-white/50 dark:bg-[#0D1124]/70 border border-slate-200/70 dark:border-[#22263F]">
            <BookCover
              theme={item.coverTheme}
              title={item.title}
              author={item.author}
              imageUrl={item.coverImageUrl}
              kind={item.kind}
              enableFallbackLookup
              className="w-[72px] h-[104px] sm:w-20 sm:h-28 rounded-xl shrink-0 border border-white/15 shadow-lg"
            />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1">
                {item.isSeriesGroup && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono-tech font-bold bg-violet-500/15 text-violet-700 dark:text-[#D8B4FE] border border-violet-500/40">
                    <Layers className="w-2.5 h-2.5" />
                    <span>Series</span>
                  </span>
                )}
                {activeItem.status && (
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-mono-tech font-semibold bg-cyan-500/12 text-cyan-700 dark:text-[#00F2FE] border border-cyan-500/35">
                    {activeItem.status}
                  </span>
                )}
                {smartPickResult?.officialTargetCount && (
                  <span
                    className="px-1.5 py-0.5 rounded text-[9px] font-mono-tech font-semibold bg-emerald-500/12 text-emerald-700 dark:text-[#00E676] border border-emerald-500/35"
                    title={
                      activeItem.officialCountSource
                        ? `Verified via ${activeItem.officialCountSource}`
                        : 'Official canonical count'
                    }
                  >
                    Official: {smartPickResult.officialTargetCount}{' '}
                    {smartPickResult.officialTargetUnit === 'chapters'
                      ? 'Ch.'
                      : smartPickResult.officialTargetUnit === 'volumes'
                        ? 'Vols'
                        : 'Books'}
                  </span>
                )}
                {item.year > 0 && (
                  <span className="text-[10px] font-mono-tech text-slate-500 dark:text-slate-400">
                    {item.year}
                  </span>
                )}
                {item.isbn && (
                  <span className="text-[10px] font-mono-tech text-slate-400 dark:text-slate-500">
                    ISBN {item.isbn}
                  </span>
                )}
              </div>

              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-tight line-clamp-2">
                {item.title}
              </h2>
              <p className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
                {item.author}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2 leading-snug">
                {item.synopsis}
              </p>

              {/* Quick Top-Level Library Action + One-Tap Smart Import */}
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {isInLibrary(activeItem.title) ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/12 border border-emerald-500/40 text-emerald-700 dark:text-[#00E676] text-[11px] font-semibold">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>In Library</span>
                  </span>
                ) : (
                  <>
                    {onSmartImportSeries && (isChapterBased || activeItem.isSeriesGroup) && (
                      <button
                        type="button"
                        disabled={isSmartImporting}
                        onClick={async () => {
                          setIsSmartImporting(true);
                          try {
                            await onSmartImportSeries(
                              activeItem,
                              snapshot?.status === 'done' ? snapshot : undefined
                            );
                          } finally {
                            setIsSmartImporting(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg grad-cyan text-slate-950 text-[11px] font-bold cursor-pointer disabled:opacity-60 shadow-[0_4px_14px_rgba(0,242,254,0.25)]"
                      >
                        {isSmartImporting ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Zap className="w-3 h-3 fill-current" />
                        )}
                        <span>{isSmartImporting ? 'Importing...' : 'Smart Import'}</span>
                      </button>
                    )}
                    {onAddToLibrary && activeSource && (
                      <button
                        type="button"
                        onClick={() => {
                          if (isChapterBased && onAddSmartImportedBook) {
                            const evalInfo = smartPickResult?.evaluationsBySourceId[activeSource.sourceId];
                            const primaryChs = sourceEntryToSeriesChapters(activeSource, {
                              classifications: evalInfo?.itemClassifications,
                              seriesTitle: activeItem.title,
                            });
                            const missingReport = detectMissingChapters({
                              primaryChapters: primaryChs,
                              officialTotalChapters:
                                smartPickResult?.officialTargetCount ??
                                activeItem.officialChapterCount ??
                                activeItem.totalChapters,
                              allResolvedSources: displaySources,
                              smartPickResult,
                            });
                            if (missingReport.missingCount > 0) {
                              setMissingPromptState({
                                open: true,
                                report: missingReport,
                                primarySource: activeSource,
                                primaryChapters: primaryChs,
                              });
                              return;
                            }
                            const onlineBook = buildSmartImportedLibraryBook({
                              item: activeItem,
                              primarySource: activeSource,
                              mergedChapters: primaryChs,
                              officialTotalChapters:
                                smartPickResult?.officialTargetCount ?? activeItem.totalChapters,
                            });
                            onAddSmartImportedBook(
                              onlineBook,
                              `Added ${activeItem.title} (${primaryChs.length} ch) from ${activeSource.sourceName}`
                            );
                            return;
                          }
                          onAddToLibrary(activeItem, activeSource.bestRelease);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-violet-500/45 bg-violet-500/12 text-violet-700 dark:text-[#D8B4FE] hover:bg-violet-500/20 text-[11px] font-semibold cursor-pointer"
                      >
                        <BookmarkPlus className="w-3 h-3" />
                        <span>Add to Library</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Series Coverage Summary Bar (for Multi-Book & Audiobook Series) */}
          {isBookSeries && activeItem.seriesBooks && (
            <section className="space-y-2.5">
              <div className="glass-panel rounded-xl p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 font-mono-tech">
                    Series Coverage ({activeItem.officialBookCount ?? activeItem.seriesBooks.length} Books
                    {activeItem.officialCountVerified ? ' · Verified' : ''})
                  </span>
                  {onAddSeriesToLibrary && displaySources.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const entries = activeItem.seriesBooks!
                          .filter((b) => b.isMainLine !== false)
                          .map((b) => {
                            const matches =
                              snapshot?.bookMatchesByTitle[normalizeKey(b.title)] ?? [];
                            const best = pickBestBookMatch(matches);
                            return best
                              ? { item: best.discoverItem, release: best.release }
                              : null;
                          })
                          .filter(
                            (e): e is { item: DiscoverItem; release: SourceReleaseOption } =>
                              e !== null
                          );
                        if (entries.length > 0) {
                          onAddSeriesToLibrary(entries, activeItem.title);
                        }
                      }}
                      className="px-2 py-0.5 rounded-lg border border-violet-500/45 bg-violet-500/12 text-violet-700 dark:text-[#D8B4FE] text-[10px] font-semibold cursor-pointer"
                    >
                      Add Series
                    </button>
                  )}
                </div>

                {displaySources.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {displaySources.map((src) => {
                      const totalBooks = activeItem.officialBookCount ?? activeItem.seriesBooks!.length;
                      const matchedCount = activeItem.seriesBooks!.filter((b) =>
                        (snapshot?.bookMatchesByTitle[normalizeKey(b.title)] ?? []).some(
                          (m) => m.sourceId === src.sourceId
                        )
                      ).length;
                      const displayCount = Math.max(matchedCount, Math.min(src.itemCount, totalBooks));
                      return (
                        <span
                          key={src.sourceId}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono-tech border ${
                            smartPick?.sourceId === src.sourceId
                              ? 'bg-cyan-500/12 border-cyan-500/45 text-cyan-700 dark:text-[#00F2FE]'
                              : 'bg-white/60 dark:bg-[#12162B] border-slate-200 dark:border-[#22263F] text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-[#00E676]" />
                          <span className="font-semibold">{src.sourceName}:</span>
                          <span>
                            {displayCount}/{totalBooks} {src.bestFormat}
                          </span>
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {snapshot?.status === 'resolving'
                      ? 'Checking enabled sources for each book in this series...'
                      : 'No sources matched books in this series.'}
                  </p>
                )}
              </div>

              {/* Ordered Books in Series List */}
              <div className="space-y-1.5">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 font-mono-tech">
                  Books in Series
                </h3>
                {activeItem.seriesBooks.map((book, idx) => {
                  const bKey = normalizeKey(book.title);
                  const matches = snapshot?.bookMatchesByTitle[bKey] ?? [];
                  const bestMatch = pickBestBookMatch(matches);
                  const isExpanded = expandedBookKey === bKey;

                  return (
                    <div
                      key={book.id}
                      className="rounded-xl border border-slate-200/80 dark:border-[#22263F] bg-white/60 dark:bg-[#0D1124]/80 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedBookKey(isExpanded ? null : bKey)}
                        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-slate-100/60 dark:hover:bg-[#141A36]/70"
                      >
                        <div className="min-w-0 flex-1 flex items-center gap-2">
                          <span className="px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-700 dark:text-[#D8B4FE] text-[10px] font-mono-tech font-bold shrink-0">
                            #{book.seriesPosition ?? idx + 1}
                          </span>
                          <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {book.title}
                          </span>
                          {book.role && book.role !== 'main' && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-mono-tech font-semibold border border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300 shrink-0 capitalize">
                              {book.role} · Optional
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`text-[10px] font-mono-tech ${
                              matches.length > 0
                                ? 'text-emerald-600 dark:text-[#00E676] font-semibold'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {matches.length > 0
                              ? `${matches.length} active`
                              : snapshot?.status === 'resolving'
                                ? 'Checking...'
                                : 'None'}
                          </span>
                          <ChevronDown
                            className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                              isExpanded ? 'rotate-180' : ''
                            }`}
                          />
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="border-t border-slate-200/70 dark:border-[#22263F] divide-y divide-slate-200/60 dark:divide-[#1B203A] bg-slate-50/60 dark:bg-[#080B19]/70">
                          {matches.length === 0 ? (
                            <div className="px-3 py-2 text-[11px] text-slate-500 dark:text-slate-400">
                              {snapshot?.status === 'resolving'
                                ? 'Resolving matching releases...'
                                : 'No direct or server release matched this book yet.'}
                            </div>
                          ) : (
                            matches.map((m, mIdx) => {
                              const isSmart = bestMatch?.release.id === m.release.id;
                              const isOffloadBackend =
                                m.sourceId === 'shelfmark-server' ||
                                m.sourceId === 'suwayomi-server' ||
                                m.sourceId === 'prowlarr-server' ||
                                m.sourceId.startsWith('prowlarr-idx-') ||
                                m.sourceId === 'readarr-server';
                              const locked = !isConnected && m.sourceTier === 'server' && !isOffloadBackend;
                              const target = getTarget(m.sourceTier);
                              const saved = isInLibrary(m.discoverItem.title);
                              const queued = isInQueue(m.discoverItem.title);
                              const sentLabel = sentServerSources[`${m.sourceId}:${m.release.id}`];

                              return (
                                <div
                                  key={`${m.sourceId}-${mIdx}`}
                                  className="px-3 py-2 flex items-center justify-between gap-2"
                                >
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-1">
                                      <span className="text-xs font-semibold text-slate-900 dark:text-white">
                                        {m.sourceName}
                                      </span>
                                      <span className="px-1.5 py-0.5 rounded text-[9px] font-mono-tech border border-cyan-500/35 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE]">
                                        {m.format}
                                      </span>
                                      {isSmart && (
                                        <span className="inline-flex items-center gap-0.5 text-[9px] font-mono-tech font-bold text-cyan-600 dark:text-[#00F2FE]">
                                          <Star className="w-2.5 h-2.5 fill-current" />
                                          <span>Best</span>
                                        </span>
                                      )}
                                      <span className="text-[10px] font-mono-tech text-slate-500 dark:text-slate-400">
                                        · {m.sizeLabel}
                                        {m.seeds !== undefined ? ` · ${m.seeds}s` : ''}
                                      </span>
                                      {m.vpnProtected && (
                                        <span className="inline-flex items-center gap-0.5 text-[9px] font-mono-tech text-emerald-600 dark:text-[#00E676]">
                                          <Shield className="w-2.5 h-2.5" />
                                          VPN
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-1 shrink-0">
                                    {saved ? (
                                      <span className="px-2 py-0.5 rounded text-[10px] font-mono-tech text-emerald-600 dark:text-[#00E676] bg-emerald-500/10">
                                        Saved
                                      </span>
                                    ) : sentLabel || queued ? (
                                      <span className="px-2 py-0.5 rounded text-[10px] font-mono-tech text-violet-600 dark:text-[#D8B4FE] bg-violet-500/10">
                                        {sentLabel || (isOffloadBackend ? getServerOffloadedStatusLabel(m.sourceId) : 'Queued')}
                                      </span>
                                    ) : (
                                      <>
                                        {onStreamItem && !locked && !isOffloadBackend && (
                                          <button
                                            type="button"
                                            onClick={() => onStreamItem(m.discoverItem, m.release)}
                                            className="h-7 px-2 rounded-lg bg-emerald-500/12 border border-emerald-500/45 text-emerald-700 dark:text-[#00E676] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                          >
                                            {m.format === 'M4B' || m.format === 'MP3' ? (
                                              <>
                                                <Play className="w-3 h-3 fill-current" />
                                                <span>Play</span>
                                              </>
                                            ) : (
                                              <>
                                                <BookOpen className="w-3 h-3" />
                                                <span>Read</span>
                                              </>
                                            )}
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (locked) {
                                              onOpenConnectModal();
                                            } else {
                                              onDownloadItem(m.discoverItem, target, m.release);
                                            }
                                          }}
                                          className={`h-7 px-2 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                                            isOffloadBackend
                                              ? 'bg-violet-500/15 border-violet-500/50 text-violet-700 dark:text-[#D8B4FE]'
                                              : 'bg-cyan-500/12 border-cyan-500/45 text-cyan-700 dark:text-[#00F2FE]'
                                          }`}
                                        >
                                          {locked ? (
                                            <Lock className="w-3 h-3" />
                                          ) : isOffloadBackend ? (
                                            <Server className="w-3 h-3" />
                                          ) : (
                                            <Download className="w-3 h-3" />
                                          )}
                                          <span>
                                            {locked
                                              ? 'Connect'
                                              : isOffloadBackend
                                                ? getServerDownloadActionLabel(m.sourceId)
                                                : 'Save'}
                                          </span>
                                        </button>
                                      </>
                                    )}
                                  </div>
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
            </section>
          )}

          {/* Available Sources List (Manga, Web Novels, Audiobooks, and Single Books) */}
          {!isBookSeries && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 font-mono-tech">
                  Sources ({resolvedSources.length} Active
                  {snapshot && snapshot.unavailableSources.length > 0
                    ? ` · ${snapshot.unavailableSources.length} Unavailable`
                    : ''}
                  )
                </h3>
              </div>

              {displaySources.length === 0 ? (
                <div className="glass-panel rounded-xl p-4 text-center space-y-1.5">
                  {snapshot?.status === 'resolving' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-cyan-500 mx-auto" />
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Checking enabled sources for live chapters &amp; downloads...
                      </p>
                    </>
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      No enabled sources actively have chapters or files for &ldquo;{activeItem.title}&rdquo;.
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {smartPickResult?.smartPickReason && (
                    <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-cyan-500/10 dark:bg-[#00F2FE]/10 border border-cyan-500/35 text-[11px] font-mono-tech text-cyan-800 dark:text-[#00F2FE]">
                      <Star className="w-3 h-3 fill-current shrink-0" />
                      <span className="truncate">
                        Smart Pick: {smartPickResult.smartPickReason}
                      </span>
                    </div>
                  )}
                  {displaySources.map((src) => {
                    const isSmart = smartPick?.sourceId === src.sourceId;
                    const isSelected = activeSource?.sourceId === src.sourceId;
                    const isOffloadBackend = isServerDownloadBackend(src);
                    const locked = !isConnected && src.sourceTier === 'server' && !isOffloadBackend;
                    const target = getTarget(src.sourceTier);
                    const evalInfo = smartPickResult?.evaluationsBySourceId[src.sourceId];
                    const showMatchedTitle =
                      src.matchedTitle &&
                      normalizeKey(src.matchedTitle) !== normalizeKey(activeItem.title);
                    const sentBadge = sentServerSources[src.sourceId];

                    return (
                      <div
                        key={src.sourceId}
                        onClick={() => setSelectedSourceId(src.sourceId)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedSourceId(src.sourceId);
                          }
                        }}
                        className={`rounded-xl px-3 py-2 border transition-all cursor-pointer space-y-1.5 ${
                          isSelected
                            ? 'bg-cyan-500/[0.08] dark:bg-[#141D3D]/95 border-cyan-500/65 dark:border-[#00F2FE]/65 shadow-[0_0_14px_rgba(0,242,254,0.12)]'
                            : 'bg-white/60 dark:bg-[#0D1124]/80 border-slate-200/80 dark:border-[#22263F] hover:border-slate-300 dark:hover:border-[#343B66]'
                        }`}
                      >
                        {/* Row 1: Source Name + Badges + Compact Actions */}
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                            <span
                              className="w-2 h-2 rounded-full bg-emerald-500 dark:bg-[#00E676] shrink-0"
                              title="Actively available"
                            />
                            <span className="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white truncate">
                              {src.sourceName}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tech font-semibold border ${
                                src.sourceTier === 'server'
                                  ? 'bg-violet-500/12 border-violet-500/35 text-violet-700 dark:text-[#D8B4FE]'
                                  : 'bg-cyan-500/10 border-cyan-500/35 text-cyan-700 dark:text-[#00F2FE]'
                              }`}
                            >
                              {src.bestFormat}
                            </span>
                            {isSmart && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-mono-tech font-bold bg-cyan-500/15 text-cyan-700 dark:text-[#00F2FE] border border-cyan-500/40">
                                <Star className="w-2.5 h-2.5 fill-current" />
                                <span>Best</span>
                              </span>
                            )}
                          </div>

                          <div
                            className="flex items-center gap-1 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {onStreamItem && !locked && !isOffloadBackend && src.items[0] && (
                              <button
                                type="button"
                                onClick={() =>
                                  onStreamItem(src.items[0].discoverItem, src.items[0].release)
                                }
                                className="h-7 px-2.5 rounded-lg grad-cyan text-slate-950 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                              >
                                {src.bestFormat === 'M4B' || src.bestFormat === 'MP3' ? (
                                  <>
                                    <Play className="w-3 h-3 fill-current" />
                                    <span>Listen</span>
                                  </>
                                ) : (
                                  <>
                                    <BookOpen className="w-3 h-3" />
                                    <span>Read</span>
                                  </>
                                )}
                              </button>
                            )}
                            {sentBadge ? (
                              <span className="h-7 px-2.5 rounded-lg bg-emerald-500/15 border border-emerald-500/45 text-emerald-700 dark:text-[#00E676] text-[11px] font-mono-tech font-bold inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>{sentBadge}</span>
                              </span>
                            ) : (() => {
                              const isBatchableSource =
                                src.items.length > 1 &&
                                (src.unit === 'chapters' ||
                                  activeItem.kind === 'series' ||
                                  activeItem.kind === 'manga' ||
                                  Boolean(activeItem.isLightNovel) ||
                                  Boolean(
                                    activeItem.seriesBooks && activeItem.seriesBooks.length > 1
                                  ));
                              return (
                              <button
                                type="button"
                                onClick={() => {
                                  if (locked) {
                                    onOpenConnectModal();
                                  } else if (isOffloadBackend && isBatchableSource && onDownloadSeries) {
                                    onDownloadSeries(
                                      src.items.map((ci) => ({
                                        item: ci.discoverItem,
                                        release: ci.release,
                                      })),
                                      'server',
                                      item.title
                                    );
                                  } else if (isOffloadBackend && src.items[0]) {
                                    onDownloadItem(
                                      src.items[0].discoverItem,
                                      'server',
                                      src.items[0].release
                                    );
                                  } else if (isBatchableSource && onDownloadSeries) {
                                    onDownloadSeries(
                                      src.items.map((ci) => ({
                                        item: ci.discoverItem,
                                        release: ci.release,
                                      })),
                                      target,
                                      item.title
                                    );
                                  } else if (src.items[0]) {
                                    onDownloadItem(
                                      src.items[0].discoverItem,
                                      target,
                                      src.items[0].release
                                    );
                                  }
                                }}
                                title={
                                  locked
                                    ? 'Connect Home Server'
                                    : isOffloadBackend
                                      ? getServerDownloadActionLabel(src.sourceId)
                                      : isBatchableSource
                                        ? 'Download All'
                                        : 'Download'
                                }
                                className={`h-7 px-2.5 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                                  isOffloadBackend
                                    ? 'grad-violet border-violet-500/60 text-white shadow-[0_4px_14px_rgba(127,0,255,0.22)]'
                                    : 'border-cyan-500/45 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] hover:bg-cyan-500/20'
                                }`}
                              >
                                {locked ? (
                                  <>
                                    <Lock className="w-3 h-3" />
                                    <span>Connect</span>
                                  </>
                                ) : isOffloadBackend ? (
                                  <>
                                    <Server className="w-3 h-3" />
                                    <span>
                                      {(() => {
                                        const req = getServerChapterRequest(activeItem.title, activeItem.kind);
                                        if (req && req.sentCount > 0 && req.totalChapters > req.sentCount) {
                                          return `Request More (${req.sentCount}/${req.totalChapters})`;
                                        }
                                        return getServerDownloadActionLabel(src.sourceId);
                                      })()}
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <Download className="w-3 h-3" />
                                    <span className="hidden sm:inline">
                                      {isBatchableSource ? 'All' : 'Save'}
                                    </span>
                                  </>
                                )}
                              </button>
                              );
                            })()}
                          </div>
                        </div>

                        {/* Row 2: Exact Availability & Coverage Summary */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono-tech text-slate-600 dark:text-slate-300 pl-3.5">
                          <span className="text-emerald-700 dark:text-[#00E676] font-semibold">
                            Active
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="font-semibold">{src.coverageLabel}</span>
                          {src.latestChapterLabel && (
                            <>
                              <span className="text-slate-400">·</span>
                              <span className="text-slate-500 dark:text-slate-400">
                                Latest: {src.latestChapterLabel}
                              </span>
                            </>
                          )}
                          {showMatchedTitle && (
                            <>
                              <span className="text-slate-400">·</span>
                              <span className="text-amber-600 dark:text-amber-300 truncate max-w-[240px]">
                                Title: &ldquo;{src.matchedTitle}&rdquo;
                              </span>
                            </>
                          )}
                        </div>

                        {/* Row 3: Transparent Content-Health & Quality Diagnostic Badges */}
                        {evalInfo && evalInfo.reasonBadges.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1 pl-3.5 pt-0.5">
                            {evalInfo.reasonBadges.map((badge, bIdx) => (
                              <span
                                key={`${src.sourceId}-badge-${bIdx}`}
                                className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tech font-semibold border ${getDiagnosticBadgeClass(
                                  badge.tone
                                )}`}
                              >
                                {badge.label}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Chapter / Track / Release List for Selected Source */}
              {activeSource && activeSource.items.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 font-mono-tech">
                      {activeSource.sourceName} ·{' '}
                      {activeItem.kind === 'audiobook'
                        ? 'Tracks'
                        : isChapterBased
                          ? 'Chapters'
                          : 'Editions'}{' '}
                      ({displayedChapterItems.length}
                      {hideBloat && activeSkippableCount > 0
                        ? ` of ${activeSource.items.length}`
                        : ''}
                      )
                    </h4>

                    {activeSkippableCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setHideBloat((prev) => !prev)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-mono-tech font-semibold border cursor-pointer transition-colors ${
                          hideBloat
                            ? 'bg-cyan-500/15 border-cyan-500/45 text-cyan-700 dark:text-[#00F2FE]'
                            : 'bg-white/60 dark:bg-[#12162B] border-slate-200 dark:border-[#22263F] text-slate-600 dark:text-slate-300 hover:border-cyan-500/40'
                        }`}
                      >
                        <Filter className="w-2.5 h-2.5" />
                        <span>
                          {hideBloat
                            ? `Main story only (${activeSkippableCount} hidden)`
                            : `Hide duplicates & bloat (${activeSkippableCount})`}
                        </span>
                      </button>
                    )}
                  </div>

                  <div className="rounded-xl border border-slate-200/80 dark:border-[#22263F] bg-slate-50/70 dark:bg-[#080B19]/80 divide-y divide-slate-200/60 dark:divide-[#1B203A] max-h-64 overflow-y-auto">
                    {displayedChapterItems.map((ci) => {
                      const saved = isInLibrary(ci.discoverItem.title);
                      const queued = isInQueue(ci.discoverItem.title);
                      const locked =
                        !isConnected &&
                        activeSource.sourceTier === 'server' &&
                        !isServerDownloadBackend(activeSource);
                      const target = getTarget(activeSource.sourceTier);
                      const cls =
                        activeEvaluation?.itemClassifications[ci.id] ?? ci.classification;
                      const showRoleBadge =
                        cls && (cls.role !== 'main' || activeHasMessiness);

                      return (
                        <div
                          key={ci.id}
                          className={`px-3 py-1.5 flex items-center justify-between gap-2 text-xs ${
                            cls?.skipRecommended ? 'opacity-70' : ''
                          }`}
                        >
                          <div className="min-w-0 flex-1 flex items-center gap-1.5">
                            {ci.numberLabel && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-[#192040] text-[10px] font-mono-tech font-bold text-slate-700 dark:text-cyan-300 shrink-0">
                                {ci.numberLabel}
                              </span>
                            )}
                            <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                              {ci.title}
                            </span>
                            {showRoleBadge && (
                              <span
                                title={cls.label}
                                className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tech font-semibold border shrink-0 ${getChapterRoleBadgeClass(
                                  cls.role,
                                  cls.skipRecommended
                                )}`}
                              >
                                {cls.skipRecommended && cls.role === 'duplicate'
                                  ? 'Duplicate · Skip'
                                  : cls.skipRecommended && (cls.role === 'extra' || cls.role === 'spinoff')
                                    ? `${cls.shortBadge} · Optional`
                                    : cls.shortBadge}
                              </span>
                            )}
                            <span className="text-[10px] font-mono-tech text-slate-400 shrink-0 hidden sm:inline">
                              · {ci.format}
                              {ci.durationLabel
                                ? ` · ${ci.durationLabel}`
                                : ci.sizeLabel
                                  ? ` · ${ci.sizeLabel}`
                                  : ''}
                            </span>
                          </div>

                          {saved ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono-tech font-semibold text-emerald-700 dark:text-[#00E676] bg-emerald-500/10 shrink-0">
                              <Check className="w-3 h-3" />
                              <span>Saved</span>
                            </span>
                          ) : queued ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono-tech font-semibold text-violet-700 dark:text-[#D8B4FE] bg-violet-500/10 shrink-0">
                              <Clock className="w-3 h-3" />
                              <span>Queued</span>
                            </span>
                          ) : (
                            <div className="flex items-center gap-1 shrink-0">
                              {onStreamItem && !locked && (
                                <button
                                  type="button"
                                  title={`${ci.format === 'MP3' || ci.format === 'M4B' ? 'Listen to' : 'Read'} ${ci.title}`}
                                  onClick={() => onStreamItem(ci.discoverItem, ci.release)}
                                  className="h-7 px-2 rounded-lg border border-emerald-500/45 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-[#00E676] flex items-center gap-1 text-[11px] font-semibold cursor-pointer"
                                >
                                  {ci.format === 'MP3' || ci.format === 'M4B' ? (
                                    <Play className="w-3 h-3 fill-current" />
                                  ) : (
                                    <BookOpen className="w-3 h-3" />
                                  )}
                                  <span>{ci.format === 'MP3' || ci.format === 'M4B' ? 'Play' : 'Read'}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                title={`Download ${ci.title}`}
                                onClick={() =>
                                  locked
                                    ? onOpenConnectModal()
                                    : onDownloadItem(ci.discoverItem, target, ci.release)
                                }
                                className="w-7 h-7 rounded-lg border border-cyan-500/45 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-700 dark:text-[#00F2FE] flex items-center justify-center cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Compact Checked Sources Without Active Chapters / Files (Always Visible Summary) */}
          {snapshot && snapshot.unavailableSources.length > 0 && (
            <div className="rounded-xl border border-slate-200/70 dark:border-[#22263F] bg-slate-50/50 dark:bg-[#090C1A]/70 px-3 py-2 space-y-1.5">
              <button
                type="button"
                onClick={() => setShowUnavailable((prev) => !prev)}
                className="w-full flex items-center justify-between gap-2 text-[11px] font-mono-tech text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>
                    No Active {isChapterBased ? 'Chapters' : 'Files'} ({snapshot.unavailableSources.length})
                  </span>
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${
                    !showUnavailable ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {!showUnavailable && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 pt-0.5">
                  {snapshot.unavailableSources.map((u) => (
                    <div
                      key={u.sourceId}
                      className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-white/50 dark:bg-[#0F1328]/80 border border-slate-200/60 dark:border-[#1E2340] text-[10px] font-mono-tech"
                    >
                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            u.isBlocked ? 'bg-rose-400' : 'bg-slate-400 dark:bg-slate-600'
                          }`}
                        />
                        {u.sourceName}
                      </span>
                      <span
                        title={u.reason}
                        className="text-slate-500 dark:text-slate-400 break-words text-right"
                      >
                        {u.reason}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Missing Chapters Prompt when importing an incomplete primary source */}
      {missingPromptState.open &&
        missingPromptState.report &&
        missingPromptState.primarySource && (
          <MissingChaptersModal
            open={missingPromptState.open}
            seriesTitle={activeItem.title}
            primarySourceId={missingPromptState.primarySource.sourceId}
            primarySourceName={missingPromptState.primarySource.sourceName}
            missingReport={missingPromptState.report}
            secondarySources={displaySources}
            smartPickResult={smartPickResult}
            isLoadingSources={snapshot?.status === 'resolving'}
            onSmartImportMissing={() => {
              const primary = missingPromptState.primarySource!;
              const completed = smartCompleteSeriesChapters({
                primaryChapters: missingPromptState.primaryChapters,
                primarySourceId: primary.sourceId,
                missingNumbers: missingPromptState.report!.missingNumbers,
                secondarySources: displaySources,
                smartPickResult,
              });
              const onlineBook = buildSmartImportedLibraryBook({
                item: activeItem,
                primarySource: primary,
                mergedChapters: completed.mergedChapters,
                officialTotalChapters: missingPromptState.report!.targetTotalChapters,
              });
              onAddSmartImportedBook?.(onlineBook, completed.summaryText);
              setMissingPromptState((prev) => ({ ...prev, open: false }));
            }}
            onManualImportChapters={(chosen) => {
              const primary = missingPromptState.primarySource!;
              const merged = sortSeriesChaptersNaturally([
                ...missingPromptState.primaryChapters,
                ...chosen,
              ]);
              const onlineBook = buildSmartImportedLibraryBook({
                item: activeItem,
                primarySource: primary,
                mergedChapters: merged,
                officialTotalChapters: missingPromptState.report!.targetTotalChapters,
              });
              const srcNames = Array.from(new Set(chosen.map((c) => c.sourceName))).join(' & ');
              onAddSmartImportedBook?.(
                onlineBook,
                `Added ${chosen.length} missing ${chosen.length === 1 ? 'chapter' : 'chapters'}${
                  srcNames ? ` from ${srcNames}` : ''
                }`
              );
              setMissingPromptState((prev) => ({ ...prev, open: false }));
            }}
            onKeepAsIs={() => {
              const primary = missingPromptState.primarySource!;
              const onlineBook = buildSmartImportedLibraryBook({
                item: activeItem,
                primarySource: primary,
                mergedChapters: missingPromptState.primaryChapters,
                officialTotalChapters: missingPromptState.report!.targetTotalChapters,
              });
              onAddSmartImportedBook?.(
                onlineBook,
                `Added ${activeItem.title} (${missingPromptState.primaryChapters.length} ch) from ${primary.sourceName}`
              );
              setMissingPromptState((prev) => ({ ...prev, open: false }));
            }}
            onClose={() => setMissingPromptState((prev) => ({ ...prev, open: false }))}
          />
        )}
    </div>
  );
};
