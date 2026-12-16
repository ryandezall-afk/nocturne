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
  Layers,
  Loader2,
  Lock,
  Play,
  Shield,
  Star,
  X,
} from 'lucide-react';
import type {
  BookSourceMatch,
  ConnectionMode,
  DiscoverItem,
  LibraryBook,
  QueueItem,
  QueueOrigin,
  ResolvedSourceEntry,
  SearchSource,
  SmartRoutingRules,
  SourceReleaseOption,
  SourceResolutionSnapshot,
} from '../types/nocturne';
import { normalizeKey } from '../services/searchGrouping';
import { pickSmartSource, resolveSourcesForItem } from '../services/sourceResolver';
import { BookCover } from './BookCover';

interface SeriesDetailModalProps {
  item: DiscoverItem | null;
  connectionMode: ConnectionMode;
  sources: SearchSource[];
  smartRouting: SmartRoutingRules;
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
  onOpenConnectModal: () => void;
}

export const SeriesDetailModal: React.FC<SeriesDetailModalProps> = ({
  item,
  connectionMode,
  sources,
  smartRouting,
  queue,
  library,
  onClose,
  onDownloadItem,
  onDownloadSeries,
  onStreamItem,
  onAddToLibrary,
  onAddSeriesToLibrary,
  onOpenConnectModal,
}) => {
  const isConnected = connectionMode === 'connected';
  const [snapshot, setSnapshot] = useState<SourceResolutionSnapshot | null>(null);
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [expandedBookKey, setExpandedBookKey] = useState<string | null>(null);
  const [showUnavailable, setShowUnavailable] = useState(false);

  useEffect(() => {
    if (!item) {
      setSnapshot(null);
      setSelectedSourceId(null);
      setExpandedBookKey(null);
      setShowUnavailable(false);
      return;
    }

    const controller = new AbortController();
    setSelectedSourceId(null);
    setShowUnavailable(false);
    if (item.seriesBooks && item.seriesBooks.length > 0) {
      setExpandedBookKey(normalizeKey(item.seriesBooks[0].title));
    } else {
      setExpandedBookKey(null);
    }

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

  const resolvedSources = snapshot?.sources ?? [];

  const smartPick = useMemo(
    () =>
      item
        ? pickSmartSource(resolvedSources, smartRouting, isConnected, item.kind)
        : null,
    [item, resolvedSources, smartRouting, isConnected]
  );

  // Auto-select Smart Pick source as soon as it appears, unless user picked another
  const activeSource: ResolvedSourceEntry | null = useMemo(() => {
    if (selectedSourceId) {
      const found = resolvedSources.find((s) => s.sourceId === selectedSourceId);
      if (found) return found;
    }
    return smartPick ?? resolvedSources[0] ?? null;
  }, [selectedSourceId, resolvedSources, smartPick]);

  if (!item) return null;

  const isChapterBased =
    item.kind === 'manga' || Boolean(item.isLightNovel);
  const isBookSeries =
    !isChapterBased && Boolean(item.seriesBooks && item.seriesBooks.length > 1);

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
    const sorted = [...matches].sort((a, b) => {
      let sa = 0;
      let sb = 0;
      if (a.format === smartRouting.preferredBookFormat || a.format === smartRouting.preferredAudioFormat) sa += 80;
      if (b.format === smartRouting.preferredBookFormat || b.format === smartRouting.preferredAudioFormat) sb += 80;
      if (isConnected && smartRouting.connectedPreference === 'server-torrents') {
        if (a.sourceTier === 'server') sa += 50;
        if (b.sourceTier === 'server') sb += 50;
      } else {
        if (a.sourceTier === 'direct') sa += 50;
        if (b.sourceTier === 'direct') sb += 50;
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
                {item.status && (
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-mono-tech font-semibold bg-cyan-500/12 text-cyan-700 dark:text-[#00F2FE] border border-cyan-500/35">
                    {item.status}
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

              {/* Quick Top-Level Library Action */}
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {isInLibrary(item.title) ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/12 border border-emerald-500/40 text-emerald-700 dark:text-[#00E676] text-[11px] font-semibold">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>In Library</span>
                  </span>
                ) : onAddToLibrary && activeSource ? (
                  <button
                    type="button"
                    onClick={() => onAddToLibrary(item, activeSource.bestRelease)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-violet-500/45 bg-violet-500/12 text-violet-700 dark:text-[#D8B4FE] hover:bg-violet-500/20 text-[11px] font-semibold cursor-pointer"
                  >
                    <BookmarkPlus className="w-3 h-3" />
                    <span>Add to Library</span>
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          {/* Series Coverage Summary Bar (for Multi-Book & Audiobook Series) */}
          {isBookSeries && item.seriesBooks && (
            <section className="space-y-2.5">
              <div className="glass-panel rounded-xl p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 font-mono-tech">
                    Series Coverage ({item.seriesBooks.length} Books)
                  </span>
                  {onAddSeriesToLibrary && resolvedSources.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const entries = item.seriesBooks!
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
                          onAddSeriesToLibrary(entries, item.title);
                        }
                      }}
                      className="px-2 py-0.5 rounded-lg border border-violet-500/45 bg-violet-500/12 text-violet-700 dark:text-[#D8B4FE] text-[10px] font-semibold cursor-pointer"
                    >
                      Add Series
                    </button>
                  )}
                </div>

                {resolvedSources.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {resolvedSources.map((src) => {
                      const matchedCount = item.seriesBooks!.filter((b) =>
                        (snapshot?.bookMatchesByTitle[normalizeKey(b.title)] ?? []).some(
                          (m) => m.sourceId === src.sourceId
                        )
                      ).length;
                      const displayCount = Math.max(matchedCount, Math.min(src.itemCount, item.seriesBooks!.length));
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
                            {displayCount}/{item.seriesBooks!.length} {src.bestFormat}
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
                {item.seriesBooks.map((book, idx) => {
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
                              const locked = !isConnected && m.sourceTier === 'server';
                              const target = getTarget(m.sourceTier);
                              const saved = isInLibrary(m.discoverItem.title);
                              const queued = isInQueue(m.discoverItem.title);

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
                                    ) : queued ? (
                                      <span className="px-2 py-0.5 rounded text-[10px] font-mono-tech text-violet-600 dark:text-[#D8B4FE] bg-violet-500/10">
                                        Queued
                                      </span>
                                    ) : (
                                      <>
                                        {onStreamItem && !locked && (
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
                                          onClick={() =>
                                            locked
                                              ? onOpenConnectModal()
                                              : onDownloadItem(m.discoverItem, target, m.release)
                                          }
                                          className="h-7 px-2 rounded-lg bg-cyan-500/12 border border-cyan-500/45 text-cyan-700 dark:text-[#00F2FE] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                        >
                                          {locked ? (
                                            <Lock className="w-3 h-3" />
                                          ) : (
                                            <Download className="w-3 h-3" />
                                          )}
                                          <span>{locked ? 'Connect' : 'Save'}</span>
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

              {resolvedSources.length === 0 ? (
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
                      No enabled sources actively have chapters or files for &ldquo;{item.title}&rdquo;.
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {resolvedSources.map((src) => {
                    const isSmart = smartPick?.sourceId === src.sourceId;
                    const isSelected = activeSource?.sourceId === src.sourceId;
                    const locked = !isConnected && src.sourceTier === 'server';
                    const target = getTarget(src.sourceTier);
                    const showMatchedTitle =
                      src.matchedTitle &&
                      normalizeKey(src.matchedTitle) !== normalizeKey(item.title);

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
                            {onStreamItem && !locked && src.items[0] && (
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
                            <button
                              type="button"
                              onClick={() => {
                                if (locked) {
                                  onOpenConnectModal();
                                } else if (src.items.length > 1 && onDownloadSeries) {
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
                              title={locked ? 'Connect Home Server' : src.items.length > 1 ? 'Download All' : 'Download'}
                              className="h-7 px-2 rounded-lg border border-cyan-500/45 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] hover:bg-cyan-500/20 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                            >
                              {locked ? (
                                <>
                                  <Lock className="w-3 h-3" />
                                  <span>Connect</span>
                                </>
                              ) : (
                                <>
                                  <Download className="w-3 h-3" />
                                  <span className="hidden sm:inline">
                                    {src.items.length > 1 ? 'All' : 'Save'}
                                  </span>
                                </>
                              )}
                            </button>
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
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Chapter / Track / Release List for Selected Source */}
              {activeSource && activeSource.items.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 font-mono-tech">
                      {activeSource.sourceName} ·{' '}
                      {item.kind === 'audiobook'
                        ? 'Tracks'
                        : isChapterBased
                          ? 'Chapters'
                          : 'Editions'}{' '}
                      ({activeSource.items.length})
                    </h4>
                  </div>

                  <div className="rounded-xl border border-slate-200/80 dark:border-[#22263F] bg-slate-50/70 dark:bg-[#080B19]/80 divide-y divide-slate-200/60 dark:divide-[#1B203A] max-h-64 overflow-y-auto">
                    {activeSource.items.map((ci) => {
                      const saved = isInLibrary(ci.discoverItem.title);
                      const queued = isInQueue(ci.discoverItem.title);
                      const locked = !isConnected && activeSource.sourceTier === 'server';
                      const target = getTarget(activeSource.sourceTier);

                      return (
                        <div
                          key={ci.id}
                          className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs"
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
                      <span className="text-slate-500 dark:text-slate-400 truncate text-right">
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
    </div>
  );
};
