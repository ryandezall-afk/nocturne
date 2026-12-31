import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  GripVertical,
  Pause,
  Play,
  RefreshCw,
  Shield,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { ConnectionMode, QueueItem } from '../types/nocturne';
import { queueService } from '../services/api';
import { hasAnyConnectedDownloader } from '../services/serverServices';
import { BookCover } from './BookCover';

interface QueueScreenProps {
  connectionMode: ConnectionMode;
  isLoading: boolean;
  queue: QueueItem[];
  onTogglePause: (id: string) => void;
  onCancelItem: (id: string) => void;
  onPromoteRequested: (id: string) => void;
  onReorderQueue: (fromId: string, toId: string) => void;
  onMoveQueueStep: (id: string, direction: 'up' | 'down') => void;
  onCleanUpQueue: () => void;
  onRefreshQueue: () => void;
  onOpenConnectModal: () => void;
  embedded?: boolean;
}

type QueueTab = 'all' | 'device' | 'server' | 'reading-list';

export const QueueScreen: React.FC<QueueScreenProps> = ({
  connectionMode,
  isLoading,
  queue,
  onTogglePause,
  onCancelItem,
  onPromoteRequested,
  onReorderQueue,
  onMoveQueueStep,
  onCleanUpQueue,
  onRefreshQueue,
  onOpenConnectModal,
  embedded = false,
}) => {
  const isConnected = connectionMode === 'connected';
  const hasServerQueueSupport =
    isConnected || hasAnyConnectedDownloader() || queue.some((q) => q.origin === 'server');
  const serverQueueError = queueService.getLastQueueError();
  const [filterTab, setFilterTab] = useState<QueueTab>('all');
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Show server transfers whenever connected to pos-agent OR using direct Tailscale server downloaders
  const modeQueue = useMemo(() => {
    if (hasServerQueueSupport) return queue;
    return queue.filter((q) => q.origin === 'device' || q.status === 'requested');
  }, [queue, hasServerQueueSupport]);

  const effectiveTab: QueueTab =
    !hasServerQueueSupport && filterTab === 'server' ? 'all' : filterTab;

  const filteredQueue = useMemo(() => {
    if (effectiveTab === 'device') {
      return modeQueue.filter((q) => q.origin === 'device' && q.status !== 'requested');
    }
    if (effectiveTab === 'server') {
      return modeQueue.filter((q) => q.origin === 'server' && q.status !== 'requested');
    }
    if (effectiveTab === 'reading-list') {
      return modeQueue.filter((q) => q.status === 'requested');
    }
    return modeQueue;
  }, [modeQueue, effectiveTab]);

  const counts = useMemo(() => {
    const downloading = modeQueue.filter(
      (q) => q.status === 'downloading' || q.status === 'paused'
    ).length;
    const queued = modeQueue.filter((q) => q.status === 'queued').length;
    const requested = modeQueue.filter((q) => q.status === 'requested').length;
    const deviceCount = modeQueue.filter(
      (q) => q.origin === 'device' && q.status !== 'requested'
    ).length;
    const serverCount = modeQueue.filter(
      (q) => q.origin === 'server' && q.status !== 'requested'
    ).length;
    return {
      downloading,
      queued,
      requested,
      deviceCount,
      serverCount,
      total: modeQueue.length,
    };
  }, [modeQueue]);

  const activeDownloads = useMemo(
    () =>
      filteredQueue.filter((q) => q.status === 'downloading' || q.status === 'paused'),
    [filteredQueue]
  );
  const queuedItems = useMemo(
    () => filteredQueue.filter((q) => q.status === 'queued'),
    [filteredQueue]
  );
  const requestedItems = useMemo(
    () => filteredQueue.filter((q) => q.status === 'requested'),
    [filteredQueue]
  );
  const completedItems = useMemo(
    () => filteredQueue.filter((q) => q.status === 'completed'),
    [filteredQueue]
  );

  const handleRefresh = () => {
    setIsRefreshing(true);
    onRefreshQueue();
    window.setTimeout(() => setIsRefreshing(false), 650);
  };

  const renderOriginBadge = (origin: QueueItem['origin']) =>
    origin === 'server' ? (
      <span className="inline-flex items-center gap-1 text-[10px] font-mono-tech font-bold text-violet-600 dark:text-[#C084FC]">
        <Shield className="w-3 h-3 text-emerald-500 dark:text-[#00E676]" />
        <span>HOME SERVER · PROTONVPN</span>
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 text-[10px] font-mono-tech font-bold text-cyan-600 dark:text-[#00F2FE]">
        <Smartphone className="w-3 h-3" />
        <span>ON DEVICE · DIRECT</span>
      </span>
    );

  const showTransfers = effectiveTab !== 'reading-list';
  const showReadingList = effectiveTab === 'all' || effectiveTab === 'reading-list';

  return (
    <div className={embedded ? 'space-y-4 pb-2' : 'space-y-5 pb-8'}>
      {/* Header & Telemetry Line */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          {embedded ? (
            <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Download Queue
            </h2>
          ) : (
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900 dark:text-white">
              Active Downloads
            </h1>
          )}
          <p className="text-xs font-mono-tech text-slate-500 dark:text-slate-400 mt-0.5">
            <span className="text-cyan-600 dark:text-[#00F2FE] font-semibold">
              {counts.downloading} Downloading
            </span>{' '}
            ·{' '}
            <span className="text-violet-600 dark:text-[#C084FC]">
              {counts.queued} Queued
            </span>{' '}
            · <span>{counts.requested} Requested</span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCleanUpQueue}
            className="min-h-[40px] px-3.5 py-2 rounded-xl glass-panel text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 hover:border-rose-500/70 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5 text-rose-500" />
            <span>Clean Up</span>
          </button>
          <button
            type="button"
            onClick={handleRefresh}
            className="min-h-[40px] px-3.5 py-2 rounded-xl glass-panel text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 hover:border-cyan-500 dark:hover:border-[#00F2FE] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-[#00F2FE]' : ''}`}
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Mode-Adaptive Filter Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
        {(
          [
            { id: 'all', label: `All (${counts.total})`, show: true },
            { id: 'device', label: `Device Queue (${counts.deviceCount})`, show: true },
            {
              id: 'server',
              label: `Server Queue (VPN) (${counts.serverCount})`,
              show: hasServerQueueSupport,
            },
            {
              id: 'reading-list',
              label: `Reading List (${counts.requested})`,
              show: true,
            },
          ] as const
        )
          .filter((t) => t.show)
          .map((tab) => {
            const active = effectiveTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
                className={`min-h-[38px] px-4 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer border ${
                  active
                    ? tab.id === 'server'
                      ? 'bg-violet-500/18 text-violet-700 dark:text-[#D8B4FE] border-violet-500/70'
                      : 'bg-cyan-500/15 dark:bg-[#00F2FE]/15 text-cyan-700 dark:text-[#00F2FE] border-cyan-500/70 dark:border-[#00F2FE]/70'
                    : 'bg-white/60 dark:bg-[#12162B]/80 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-[#22263F]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
      </div>

      {serverQueueError && (
        <div className="rounded-2xl bg-rose-500/10 border border-rose-500/40 px-4 py-3 flex items-start gap-2.5 text-xs text-rose-700 dark:text-rose-300">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-500" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="font-bold">Server Queue Connection Error</p>
            <p className="font-mono-tech text-[11px] break-all">{serverQueueError}</p>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4" aria-busy="true">
          {[1, 2].map((n) => (
            <div key={n} className="glass-panel rounded-2xl p-4 h-44 animate-pulse" />
          ))}
        </div>
      ) : filteredQueue.length === 0 ? (
        <div className="glass-panel rounded-2xl p-10 text-center space-y-2.5">
          <Download className="w-8 h-8 mx-auto text-slate-400" />
          <p className="text-base font-semibold text-slate-900 dark:text-white">
            No transfers in this queue
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
            Download direct EPUBs and manga from Discover, or connect Power of Simple to run VPN-protected server queues.
          </p>
          {!isConnected && (
            <button
              type="button"
              onClick={onOpenConnectModal}
              className="mt-1 min-h-[40px] px-4 py-2 rounded-xl grad-violet text-white text-xs font-bold cursor-pointer"
            >
              Connect Power of Simple
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          {/* Active Transfers */}
          {showTransfers && (
            <section className="space-y-3">
              <h2 className="text-xs font-semibold tracking-wider text-slate-500 dark:text-slate-400">
                Active Transfers ({activeDownloads.length})
              </h2>

              {activeDownloads.length === 0 ? (
                <div className="glass-panel rounded-2xl p-5 text-xs text-slate-500 dark:text-slate-400">
                  No active transfers right now. Start a queued item or fetch from Discover.
                </div>
              ) : (
                activeDownloads.map((item) => {
                  const isPaused = item.status === 'paused';
                  const isServer = item.origin === 'server';
                  return (
                    <article
                      key={item.id}
                      className={`glass-panel-elevated rounded-2xl p-4 space-y-3.5 border ${
                        isServer
                          ? 'border-violet-500/45 dark:border-[#A855F7]/50 shadow-[0_0_24px_rgba(127,0,255,0.12)]'
                          : 'border-cyan-500/45 dark:border-[#00F2FE]/45 shadow-[0_0_24px_rgba(0,242,254,0.1)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-200/70 dark:border-[#22263F]">
                        {renderOriginBadge(item.origin)}
                        <span className="text-[10px] font-mono-tech text-slate-500 dark:text-slate-400">
                          {item.format} · {item.sizeLabel}
                        </span>
                      </div>

                      <div className="flex gap-3.5 items-start">
                        <BookCover
                          theme={item.coverTheme}
                          title={item.title}
                          compact
                          className="w-14 h-20 rounded-xl shrink-0 border border-white/15"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                            {item.title}
                          </p>
                          <p className="text-xs font-mono-tech">
                            <span className="text-cyan-600 dark:text-[#00F2FE] font-semibold">
                              {Math.round(item.progress)}%
                            </span>{' '}
                            ·{' '}
                            <span className="text-slate-600 dark:text-slate-300">
                              {isPaused ? 'Paused' : `${item.speedMbps.toFixed(1)} MB/s`}
                            </span>{' '}
                            ·{' '}
                            <span className="text-slate-500 dark:text-slate-400">
                              {item.etaLabel}
                            </span>
                          </p>
                          <p className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                            {item.sourceName} · Seeds: {item.seeds}
                          </p>
                          {item.errorMessage && (
                            <p className="text-[11px] font-mono-tech text-rose-600 dark:text-rose-300 bg-rose-500/10 border border-rose-500/35 rounded-lg px-2.5 py-1.5 mt-1 break-all">
                              {item.errorMessage}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="h-2 rounded-full bg-slate-200 dark:bg-[#1B2040] overflow-hidden">
                        <div
                          className={`h-full transition-all duration-500 ${
                            isPaused
                              ? 'bg-amber-400'
                              : isServer
                              ? 'grad-transfer'
                              : 'grad-cyan'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(4, item.progress))}%` }}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => onTogglePause(item.id)}
                          className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 dark:border-[#2D3359] bg-white/70 dark:bg-[#161B36] text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-1.5 hover:border-cyan-500 dark:hover:border-[#00F2FE] cursor-pointer"
                        >
                          {isPaused ? (
                            <>
                              <Play className="w-3.5 h-3.5 text-emerald-500" />
                              <span>Resume</span>
                            </>
                          ) : (
                            <>
                              <Pause className="w-3.5 h-3.5 text-cyan-500 dark:text-[#00F2FE]" />
                              <span>Pause</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onCancelItem(item.id)}
                          className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 dark:border-[#2D3359] bg-white/70 dark:bg-[#161B36] text-xs font-semibold text-rose-600 dark:text-rose-400 flex items-center justify-center gap-1.5 hover:border-rose-500/70 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Cancel</span>
                        </button>
                      </div>
                    </article>
                  );
                })
              )}

              {completedItems.length > 0 && (
                <div className="space-y-2 pt-2">
                  <h3 className="text-xs font-semibold tracking-wider text-emerald-600 dark:text-[#00E676]">
                    Imported to Library ({completedItems.length})
                  </h3>
                  {completedItems.map((item) => (
                    <div
                      key={item.id}
                      className="glass-panel rounded-xl p-3 flex items-center justify-between gap-3 border border-emerald-500/35"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 dark:text-[#00E676] shrink-0" />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {item.title}
                          </p>
                          <div className="flex items-center gap-2 mt-0.5">
                            {renderOriginBadge(item.origin)}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onCancelItem(item.id)}
                        aria-label={`Dismiss ${item.title}`}
                        className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Queue Order List & Reading List */}
          <div className="space-y-5">
            {showTransfers && (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold tracking-wider text-slate-500 dark:text-slate-400">
                    Up Next · Prioritize Queue
                  </h2>
                  <span className="text-[11px] font-mono-tech text-violet-600 dark:text-[#C084FC]">
                    {queuedItems.length} queued
                  </span>
                </div>

                {queuedItems.length === 0 ? (
                  <div className="glass-panel rounded-2xl p-5 text-xs text-slate-500 dark:text-slate-400">
                    No items waiting in queue.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {queuedItems.map((item, idx) => (
                      <div
                        key={item.id}
                        draggable
                        onDragStart={() => setDraggedId(item.id)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (draggedId && draggedId !== item.id) {
                            onReorderQueue(draggedId, item.id);
                          }
                          setDraggedId(null);
                        }}
                        className={`glass-panel rounded-2xl p-3.5 flex items-center gap-3 transition-all ${
                          draggedId === item.id
                            ? 'opacity-60 border-violet-500'
                            : 'hover:border-violet-500/60'
                        }`}
                      >
                        <div
                          className="text-slate-400 dark:text-slate-500 cursor-grab active:cursor-grabbing shrink-0"
                          title="Drag to reorder"
                        >
                          <GripVertical className="w-4 h-4" />
                        </div>

                        <BookCover
                          theme={item.coverTheme}
                          title={item.title}
                          compact
                          className="w-11 h-14 rounded-lg shrink-0 border border-white/15"
                        />

                        <div className="min-w-0 flex-1 space-y-0.5">
                          {renderOriginBadge(item.origin)}
                          <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {item.title}
                          </p>
                          <p className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400 truncate">
                            {item.format} · {item.etaLabel} · Seeds: {item.seeds}
                          </p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => onMoveQueueStep(item.id, 'up')}
                            aria-label={`Move ${item.title} up`}
                            className="min-w-[34px] min-h-[34px] rounded-lg border border-slate-300 dark:border-[#2D3359] flex items-center justify-center text-slate-600 dark:text-slate-300 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === queuedItems.length - 1}
                            onClick={() => onMoveQueueStep(item.id, 'down')}
                            aria-label={`Move ${item.title} down`}
                            className="min-w-[34px] min-h-[34px] rounded-lg border border-slate-300 dark:border-[#2D3359] flex items-center justify-center text-slate-600 dark:text-slate-300 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onCancelItem(item.id)}
                            aria-label={`Cancel ${item.title}`}
                            className="min-w-[34px] min-h-[34px] rounded-lg border border-slate-300 dark:border-[#2D3359] flex items-center justify-center text-rose-500 hover:border-rose-500/70 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {showReadingList && (
              <section className="space-y-3">
                <h2 className="text-xs font-semibold tracking-wider text-slate-500 dark:text-slate-400">
                  Reading List · Requested ({requestedItems.length})
                </h2>

                {requestedItems.length === 0 ? (
                  <div className="glass-panel rounded-2xl p-5 text-xs text-slate-500 dark:text-slate-400">
                    All requested items have been moved to active downloads.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {requestedItems.map((item) => {
                      const needsServer = item.origin === 'server' && !isConnected;
                      return (
                        <div
                          key={item.id}
                          className="glass-panel rounded-2xl p-3.5 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <BookCover
                              theme={item.coverTheme}
                              title={item.title}
                              compact
                              className="w-11 h-14 rounded-lg shrink-0 border border-white/15"
                            />
                            <div className="min-w-0 space-y-0.5">
                              {renderOriginBadge(item.origin)}
                              <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                                {item.title}
                              </p>
                              <p className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400 truncate">
                                {item.format} · {item.sizeLabel} · {item.sourceName}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              needsServer
                                ? onOpenConnectModal()
                                : onPromoteRequested(item.id)
                            }
                            className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer ${
                              needsServer
                                ? 'border border-violet-500/60 bg-violet-500/12 text-violet-700 dark:text-[#D8B4FE]'
                                : 'grad-cyan text-slate-950'
                            }`}
                          >
                            {needsServer ? 'Connect' : 'Fetch Now'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
