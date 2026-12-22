import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Download,
  Headphones,
  ListMusic,
  Loader2,
  Play,
  Server,
  Trash2,
  Volume2,
} from 'lucide-react';
import type {
  AudioPlayerState,
  ConnectionMode,
  LibraryBook,
  QueueItem,
} from '../types/nocturne';
import {
  fetchAdapterChapters,
  fetchAudiobookshelfPlayback,
  resolveLibriVoxTracks,
} from '../services/api';
import {
  computeChapterPlaybackMetrics,
  formatAudioTime,
} from '../services/audioChapterUtils';
import { isBookOffline } from '../services/librarySync';
import {
  getServerChapterRequest,
  type ServerChapterEntry,
} from '../services/serverChapterRequests';
import { BookCover } from './BookCover';
import { DeleteLibraryConfirmModal } from './DeleteLibraryConfirmModal';

export interface AudiobookChapterRow {
  id: string;
  title: string;
  start?: number;
  end?: number;
  streamUrl?: string;
  durationLabel?: string;
}

interface AudiobookDetailViewProps {
  book: LibraryBook;
  player: AudioPlayerState;
  connectionMode: ConnectionMode;
  isSignedIn?: boolean;
  queue?: QueueItem[];
  onStartOrContinue: (book: LibraryBook) => void;
  onSelectChapter: (
    book: LibraryBook,
    chapterIdx: number,
    streamUrl?: string,
    startSeconds?: number,
    resolvedChapters?: { id: string; title: string; start: number; end: number; streamUrl?: string }[]
  ) => void;
  onDownloadForOffline?: (book: LibraryBook) => void;
  onRemoveDownloadKeepInLibrary?: (bookId: string) => void;
  onTogglePinOffline: (bookId: string) => void;
  onDeleteFromLibrary?: (bookId: string) => void | Promise<void>;
  onClose?: () => void;
  canSendToServer?: boolean;
  onSendToServer?: (book: LibraryBook, chapters?: ServerChapterEntry[]) => void;
}

export const AudiobookDetailView: React.FC<AudiobookDetailViewProps> = ({
  book,
  player,
  connectionMode,
  isSignedIn = false,
  queue = [],
  onStartOrContinue,
  onSelectChapter,
  onDownloadForOffline,
  onRemoveDownloadKeepInLibrary,
  onTogglePinOffline,
  onDeleteFromLibrary,
  onClose,
  canSendToServer = false,
  onSendToServer,
}) => {
  const isConnected = connectionMode === 'connected';
  const isOffline = isBookOffline(book);
  const isServerItem = book.location === 'server' || book.location === 'both';
  const isCurrentTrack = player.activeBookId === book.id;
  const isPlaying = isCurrentTrack && player.isPlaying;

  const [chaptersLoading, setChaptersLoading] = useState(false);
  const [chapters, setChapters] = useState<AudiobookChapterRow[]>([]);
  const [confirmRemoveOffline, setConfirmRemoveOffline] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  const activeDownload = queue.find(
    (q) =>
      (q.discoverId === book.id || q.title.toLowerCase() === book.title.toLowerCase()) &&
      (q.status === 'downloading' || q.status === 'queued')
  );
  const isDownloading = Boolean(activeDownload);

  useEffect(() => {
    setConfirmRemoveOffline(false);
    if (book.audioChapters && book.audioChapters.length > 0) {
      setChaptersLoading(false);
      setChapters(
        book.audioChapters.map((c) => ({
          id: c.id,
          title: c.title,
          start: c.start,
          end: c.end,
          streamUrl: c.streamUrl,
        }))
      );
      return;
    }

    let cancelled = false;
    setChaptersLoading(true);
    setChapters([]);

    void (async () => {
      try {
        let rows: AudiobookChapterRow[] = [];
        if (book.audioRssUrl) {
          const lv = await resolveLibriVoxTracks(book.audioRssUrl);
          if (lv?.tracks.length) {
            rows = lv.tracks.map((t) => ({
              id: t.id,
              title: t.title,
              start: t.start,
              end: t.end,
              streamUrl: t.streamUrl,
            }));
          }
        }
        if (rows.length === 0 && book.audiobookshelfItemId && isConnected) {
          const playback = await fetchAudiobookshelfPlayback(book.audiobookshelfItemId);
          if (playback.chapters.length > 0) {
            rows = playback.chapters.map((c) => ({
              id: c.id,
              title: c.title,
              start: c.start,
              end: c.end,
            }));
          }
        }
        if (rows.length === 0 && book.sourceId) {
          const chs = await fetchAdapterChapters(book);
          rows = chs.map((c) => ({
            id: c.id,
            title: c.title,
            streamUrl: c.audioUrl || c.url,
            durationLabel: c.durationLabel,
          }));
        }
        if (!cancelled) {
          setChapters(rows);
          setChaptersLoading(false);
        }
      } catch {
        if (!cancelled) {
          setChapters([]);
          setChaptersLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [book.id, book.audioChapters?.length, book.audioRssUrl, book.audiobookshelfItemId, book.sourceId, isConnected]); // eslint-disable-line react-hooks/exhaustive-deps

  const metrics = computeChapterPlaybackMetrics(book);
  const hasProgress = (book.progress ?? 0) > 0 || (book.currentSeconds ?? 0) > 0;
  const primaryLabel = hasProgress ? 'Continue Listening' : 'Start Listening';

  const totalDurationLabel =
    book.durationLabel ||
    (book.durationSeconds ? formatAudioTime(book.durationSeconds) : book.sizeLabel);

  const curChapterIdx = Math.max(0, (book.currentChapter ?? 1) - 1);
  const chProgressMap = book.chapterProgress ?? {};

  const getChapterStatus = (row: AudiobookChapterRow, idx: number) => {
    const entry = chProgressMap[row.id];
    if (book.progress >= 100 || entry?.completed || (entry && entry.progress >= 100)) {
      return { state: 'finished' as const, pct: 100, remainingSec: 0 };
    }
    if (idx < curChapterIdx && hasProgress) {
      return { state: 'finished' as const, pct: 100, remainingSec: 0 };
    }
    if (idx === curChapterIdx && (hasProgress || isCurrentTrack)) {
      const chDur =
        row.end !== undefined && row.start !== undefined && row.end > row.start
          ? row.end - row.start
          : metrics.chapterDuration;
      const elapsed = metrics.chapterIndex === idx ? metrics.chapterElapsed : 0;
      const pct = entry?.progress ?? (chDur > 0 ? Math.round((elapsed / chDur) * 100) : 0);
      return {
        state: 'in-progress' as const,
        pct: Math.min(99, Math.max(pct, 1)),
        remainingSec: Math.max(0, chDur - elapsed),
      };
    }
    if (entry && entry.progress > 0) {
      return { state: 'in-progress' as const, pct: entry.progress, remainingSec: 0 };
    }
    return { state: 'unplayed' as const, pct: 0, remainingSec: 0 };
  };

  const finishedCount = chapters.filter((r, i) => getChapterStatus(r, i).state === 'finished').length;
  const normalizedForPlayer =
    chapters.length > 0
      ? chapters.map((c, idx) => ({
          id: c.id,
          title: c.title,
          start: c.start ?? 0,
          end: c.end ?? 0,
          streamUrl: c.streamUrl,
          index: idx,
        }))
      : undefined;

  return (
    <div className="space-y-4">
      {/* Header Layout: Cover (Left) + Metadata, Progress & Inline Action Row (Right) */}
      <div className="flex gap-3.5 items-start">
        <div className="relative w-24 h-36 sm:w-28 sm:h-40 shrink-0">
          <BookCover
            theme={book.coverTheme}
            title={book.title}
            author={book.author}
            imageUrl={book.coverImageUrl}
            kind="audiobook"
            enableFallbackLookup
            className="w-full h-full rounded-xl border border-emerald-400/40 shadow-[0_10px_28px_rgba(0,0,0,0.45)]"
          />
          <div className="absolute top-1.5 right-1.5">
            {isOffline ? (
              <span
                title="Downloaded locally for offline listening"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/75 backdrop-blur-md border border-cyan-400/50 text-[9px] font-mono-tech text-cyan-200"
              >
                <span aria-hidden="true">📱</span>
                <span>Offline</span>
              </span>
            ) : (
              <span
                title="Online stream — zero local storage used"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/75 backdrop-blur-md border border-violet-400/50 text-[9px] font-mono-tech text-violet-200"
              >
                <span aria-hidden="true">☁️</span>
                <span>Online</span>
              </span>
            )}
          </div>
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="text-[11px] font-mono-tech text-emerald-600 dark:text-[#00E676]">
            {book.format} · {totalDurationLabel}
            {book.year > 0 ? ` · ${book.year}` : ''}
          </p>
          <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-tight line-clamp-2">
            {book.title}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 truncate">
            {book.author}
            {book.narrator ? ` · Narrated by ${book.narrator}` : ''}
          </p>

          {/* Overall Progress Bar */}
          <div className="pt-1 space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tech">
              <span className="text-slate-500 dark:text-slate-400 truncate">
                Ch. {book.currentChapter ?? 1}
                {chapters.length > 0 || book.totalChapters
                  ? ` / ${chapters.length || book.totalChapters}`
                  : ''}
              </span>
              <span className="text-emerald-600 dark:text-[#00E676] font-semibold shrink-0">
                {book.statusLabel}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-[#1E2447] overflow-hidden">
              <div
                className="h-full grad-emerald transition-all"
                style={{ width: `${Math.max(book.progress ?? 0, 3)}%` }}
              />
            </div>
          </div>

          {/* Inline Action Row directly under progress bar (horizontal flex next to cover) */}
          <div
            className="pt-1.5 flex items-center gap-2 flex-wrap sm:flex-nowrap"
            style={{ display: 'flex', gap: '8px', alignItems: 'center' }}
          >
            <button
              type="button"
              onClick={() => {
                onStartOrContinue(book);
                onClose?.();
              }}
              className="flex-1 min-w-[120px] min-h-[38px] px-3 py-1.5 rounded-xl grad-emerald text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.985] transition-transform shadow-[0_6px_18px_rgba(0,230,118,0.25)]"
            >
              <Headphones className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{primaryLabel}</span>
            </button>

            {isDownloading ? (
              <button
                type="button"
                disabled
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-cyan-500/50 bg-cyan-500/15 text-cyan-700 dark:text-[#00F2FE] text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span className="font-mono-tech">
                  {activeDownload?.progress ? `${Math.round(activeDownload.progress)}%` : 'Saving...'}
                </span>
              </button>
            ) : isOffline ? (
              <button
                type="button"
                onClick={() => {
                  if (confirmRemoveOffline) {
                    setConfirmRemoveOffline(false);
                    if (onRemoveDownloadKeepInLibrary) {
                      onRemoveDownloadKeepInLibrary(book.id);
                    } else {
                      onTogglePinOffline(book.id);
                    }
                  } else {
                    setConfirmRemoveOffline(true);
                  }
                }}
                title="Downloaded for offline listening — tap to remove local copy"
                className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
                  confirmRemoveOffline
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25'
                    : 'border-emerald-500/50 bg-emerald-500/12 text-emerald-700 dark:text-[#00E676] hover:bg-emerald-500/20'
                }`}
              >
                {confirmRemoveOffline ? (
                  <>
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Remove?</span>
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span>Offline</span>
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setConfirmRemoveOffline(false);
                  if (onDownloadForOffline) {
                    onDownloadForOffline(book);
                  } else {
                    onTogglePinOffline(book.id);
                  }
                }}
                title="Download to local vault for offline listening"
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-cyan-500/60 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] hover:bg-cyan-500/20 text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>Download</span>
              </button>
            )}

            {/* Send to Server / Request More Chapters */}
            {canSendToServer && onSendToServer && (() => {
              const req = getServerChapterRequest(book.title, 'audiobook');
              const sentCount = book.serverRequestedCount ?? req?.sentCount ?? 0;
              const totalKnown =
                chapters.length ||
                book.serverTotalChapters ||
                req?.totalChapters ||
                book.totalChapters ||
                0;
              const remaining = totalKnown > sentCount ? totalKnown - sentCount : 0;
              const label =
                sentCount > 0 && remaining > 0
                  ? `Request More (${remaining} left)`
                  : sentCount > 0
                    ? `Server (${sentCount})`
                    : 'Send to Server';
              return (
                <button
                  type="button"
                  onClick={() => {
                    const mapped: ServerChapterEntry[] = chapters.map((ch, idx) => ({
                      id: ch.id,
                      title: ch.title,
                      chapterNumber: idx + 1,
                      numberLabel: `Ch. ${idx + 1}`,
                      format: book.format,
                      durationLabel: ch.durationLabel,
                    }));
                    onSendToServer(book, mapped);
                  }}
                  title="Send chapters to your configured Home Server or request more later"
                  className="min-h-[38px] px-3 py-1.5 rounded-xl border border-violet-500/55 bg-violet-500/12 text-violet-700 dark:text-[#D8B4FE] hover:bg-violet-500/22 text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                >
                  <Server className="w-3.5 h-3.5 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })()}
          </div>
        </div>
      </div>

      {/* Description / Synopsis */}
      {book.synopsis && (
        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          {book.synopsis}
        </p>
      )}

      {/* Chapters / Tracks List directly below description */}
      <div className="rounded-xl border border-slate-200/80 dark:border-[#22263F] bg-slate-50/60 dark:bg-[#080B19]/75 overflow-hidden">
        <div className="px-3 py-2 border-b border-slate-200/70 dark:border-[#1E2440] flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider font-mono-tech text-slate-600 dark:text-slate-300">
            <ListMusic className="w-3.5 h-3.5 text-emerald-500 dark:text-[#00E676]" />
            <span>Chapters ({chapters.length || book.totalChapters || 1})</span>
          </span>
          {chapters.length > 0 && (
            <span className="text-[10px] font-mono-tech text-emerald-600 dark:text-[#00E676] font-semibold">
              {finishedCount}/{chapters.length} finished
            </span>
          )}
        </div>

        {chaptersLoading ? (
          <div className="px-3 py-4 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-500" />
            <span>Loading audiobook chapters...</span>
          </div>
        ) : chapters.length === 0 ? (
          <button
            type="button"
            onClick={() => {
              onStartOrContinue(book);
              onClose?.();
            }}
            className="w-full px-3 py-3 text-left flex items-center justify-between gap-2 text-xs hover:bg-slate-100/80 dark:hover:bg-[#111730] cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Play className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                Full Audiobook ({book.format})
              </span>
            </div>
            <span className="text-[10px] font-mono-tech text-slate-500 dark:text-slate-400 shrink-0">
              {totalDurationLabel}
            </span>
          </button>
        ) : (
          <div className="divide-y divide-slate-200/60 dark:divide-[#1B203A] max-h-64 overflow-y-auto">
            {chapters.map((ch, idx) => {
              const status = getChapterStatus(ch, idx);
              const isActive = idx === curChapterIdx && (isCurrentTrack || status.state === 'in-progress');
              const durationStr =
                ch.durationLabel ||
                (ch.end !== undefined && ch.start !== undefined && ch.end > ch.start
                  ? formatAudioTime(ch.end - ch.start)
                  : undefined);

              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => {
                    onSelectChapter(
                      book,
                      idx,
                      ch.streamUrl,
                      ch.streamUrl ? 0 : ch.start,
                      normalizedForPlayer?.map(({ id, title, start, end, streamUrl }) => ({
                        id,
                        title,
                        start,
                        end,
                        streamUrl,
                      }))
                    );
                    onClose?.();
                  }}
                  className={`w-full px-3 py-2.5 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-emerald-500/10 dark:bg-[#0F2422]'
                      : 'hover:bg-slate-100/80 dark:hover:bg-[#111730]'
                  } ${status.state === 'finished' && !isActive ? 'opacity-75' : ''}`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {status.state === 'finished' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 dark:text-[#00E676] shrink-0" />
                      ) : isActive && isPlaying ? (
                        <Volume2 className="w-3.5 h-3.5 text-emerald-500 dark:text-[#00E676] shrink-0" />
                      ) : status.state === 'in-progress' ? (
                        <Clock className="w-3.5 h-3.5 text-cyan-500 dark:text-[#00F2FE] shrink-0" />
                      ) : (
                        <span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-600 mx-[3px] shrink-0" />
                      )}
                      <span
                        className={`text-xs truncate ${
                          status.state === 'finished'
                            ? 'text-slate-500 dark:text-slate-400'
                            : 'font-semibold text-slate-800 dark:text-slate-100'
                        }`}
                      >
                        {ch.title}
                      </span>
                    </div>

                    {status.state === 'in-progress' && (
                      <div className="pl-5 flex items-center gap-2">
                        <div className="w-20 h-1 rounded-full bg-slate-200 dark:bg-[#1E2447] overflow-hidden shrink-0">
                          <div
                            className="h-full grad-emerald"
                            style={{ width: `${Math.max(status.pct, 6)}%` }}
                          />
                        </div>
                        <span className="text-[10px] font-mono-tech text-emerald-600 dark:text-[#00E676] truncate">
                          {status.remainingSec > 0
                            ? `${formatAudioTime(status.remainingSec)} left`
                            : `${status.pct}%`}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {durationStr && (
                      <span className="text-[10px] font-mono-tech text-slate-500 dark:text-slate-400">
                        {durationStr}
                      </span>
                    )}
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tech font-semibold ${
                        status.state === 'finished'
                          ? 'bg-emerald-500/12 text-emerald-700 dark:text-[#00E676]'
                          : status.state === 'in-progress'
                          ? 'bg-cyan-500/12 text-cyan-700 dark:text-[#00F2FE]'
                          : 'bg-slate-200/70 dark:bg-[#192040] text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {status.state === 'finished'
                        ? 'Finished'
                        : status.state === 'in-progress'
                        ? isActive && isPlaying
                          ? 'Playing'
                          : 'In Progress'
                        : 'Unplayed'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Secondary Action: Delete from Library */}
      {onDeleteFromLibrary && (
        <div className="pt-1">
          <button
            type="button"
            onClick={() => setDeleteModalOpen(true)}
            className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span>Delete from Library</span>
          </button>
        </div>
      )}

      {/* Technical Metadata Footer */}
      <div className="border-t border-slate-200 dark:border-[#22263F] pt-3 space-y-1.5 text-xs font-mono-tech">
        <div className="flex justify-between">
          <span className="text-slate-500 dark:text-slate-400">Format</span>
          <span className="text-slate-800 dark:text-slate-200">
            {book.format} · {book.bitrate ?? '128kbps'}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-500 dark:text-slate-400">Location</span>
          <span className="text-slate-800 dark:text-slate-200">
            {isOffline && isServerItem && isConnected
              ? 'Offline + Home Server'
              : isOffline
              ? 'On-Device Local Vault'
              : isServerItem
              ? 'Home Server'
              : 'Online Stream'}
          </span>
        </div>
      </div>

      <DeleteLibraryConfirmModal
        book={deleteModalOpen ? book : null}
        isSignedIn={isSignedIn}
        onCancel={() => setDeleteModalOpen(false)}
        onConfirm={(bookToDelete) => {
          setDeleteModalOpen(false);
          onClose?.();
          void onDeleteFromLibrary?.(bookToDelete.id);
        }}
      />
    </div>
  );
};
