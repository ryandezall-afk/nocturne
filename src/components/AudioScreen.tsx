import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  Cloud,
  Headphones,
  ListMusic,
  Moon,
  Pause,
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  Smartphone,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import { AudioPlayerState, ConnectionMode, LibraryBook } from '../types/nocturne';
import { BookCover } from './BookCover';

interface AudioScreenProps {
  connectionMode: ConnectionMode;
  isLoading: boolean;
  audiobooks: LibraryBook[];
  player: AudioPlayerState;
  onSelectTrack: (bookId: string, autoPlay?: boolean) => void;
  onTogglePlay: () => void;
  onSeek: (bookId: string, seconds: number) => void;
  onSkip: (deltaSeconds: number) => void;
  onChangeRate: (rate: number) => void;
  onSetSleepTimer: (minutes: number | null) => void;
  onSelectChapter: (bookId: string, chapterNum: number) => void;
  onImportAudiobook: (title: string, author: string, durationHours: number) => Promise<void>;
  onTogglePinOffline: (bookId: string) => void;
  onOpenConnectModal: () => void;
}

const SPEED_STEPS = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5];
const WAVEFORM_BARS = [
  24, 48, 72, 36, 84, 62, 30, 92, 56, 44, 78, 96, 42, 68, 88, 34, 60, 76, 46, 86, 52, 38, 70, 44,
];

export function formatTimecode(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const AudioScreen: React.FC<AudioScreenProps> = ({
  connectionMode,
  isLoading,
  audiobooks,
  player,
  onSelectTrack,
  onTogglePlay,
  onSeek,
  onSkip,
  onChangeRate,
  onSetSleepTimer,
  onSelectChapter,
  onImportAudiobook,
  onTogglePinOffline,
  onOpenConnectModal,
}) => {
  const isConnected = connectionMode === 'connected';
  const [searchQuery, setSearchQuery] = useState('');
  const [showChapters, setShowChapters] = useState(false);
  const [showSleepMenu, setShowSleepMenu] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [impTitle, setImpTitle] = useState('');
  const [impAuthor, setImpAuthor] = useState('');
  const [impHours, setImpHours] = useState('11');
  const [bookmarks, setBookmarks] = useState<{ bookId: string; sec: number; label: string }[]>([]);

  // Standalone Mode: local device audiobooks only; Connected: full server + local library
  const visibleAudiobooks = useMemo(() => {
    if (isConnected) return audiobooks;
    return audiobooks.filter(
      (b) => b.cachedLocally || b.location === 'local' || b.location === 'both'
    );
  }, [audiobooks, isConnected]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return visibleAudiobooks;
    return visibleAudiobooks.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q)
    );
  }, [visibleAudiobooks, searchQuery]);

  const activeTrack =
    visibleAudiobooks.find((b) => b.id === player.activeBookId) ??
    visibleAudiobooks[0] ??
    null;

  const cycleSpeed = () => {
    const idx = SPEED_STEPS.indexOf(player.playbackRate);
    const next = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length];
    onChangeRate(next);
  };

  const handleAddBookmark = () => {
    if (!activeTrack) return;
    const sec = activeTrack.currentSeconds ?? 0;
    setBookmarks((prev) => [
      {
        bookId: activeTrack.id,
        sec,
        label: `Ch. ${activeTrack.currentChapter ?? 1} · ${formatTimecode(sec)}`,
      },
      ...prev.slice(0, 7),
    ]);
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!impTitle.trim() || !impAuthor.trim()) return;
    await onImportAudiobook(impTitle.trim(), impAuthor.trim(), Math.max(1, Number(impHours) || 10));
    setImpTitle('');
    setImpAuthor('');
    setImportOpen(false);
  };

  const renderPlayerPanel = (track: LibraryBook) => {
    const totalSec = track.durationSeconds ?? 36000;
    const currentSec = track.currentSeconds ?? 0;
    const isThisPlaying = player.activeBookId === track.id && player.isPlaying;
    const chaptersCount = track.totalChapters ?? 18;
    const activeChapter = track.currentChapter ?? 1;
    const trackBookmarks = bookmarks.filter((b) => b.bookId === track.id);

    return (
      <div className="glass-panel-elevated rounded-2xl p-5 space-y-5 border border-emerald-500/35 dark:border-[#00E676]/30">
        {/* Track Header */}
        <div className="flex items-center gap-4">
          <BookCover
            theme={track.coverTheme}
            title={track.title}
            author={track.author}
            className="w-20 h-20 rounded-2xl shrink-0 border border-emerald-400/40 shadow-lg"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-mono-tech text-emerald-600 dark:text-[#00E676] font-semibold">
                {track.format} · {track.bitrate ?? '128kbps'}
              </p>
              {isConnected && (
                <button
                  type="button"
                  onClick={() => onTogglePinOffline(track.id)}
                  className="text-[10px] font-mono-tech font-semibold text-cyan-600 dark:text-[#00F2FE] flex items-center gap-1 hover:underline cursor-pointer"
                >
                  {track.cachedLocally ? (
                    <>
                      <PinOff className="w-3 h-3" />
                      <span>Cached Offline</span>
                    </>
                  ) : (
                    <>
                      <Pin className="w-3 h-3" />
                      <span>Stream · Pin</span>
                    </>
                  )}
                </button>
              )}
            </div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
              {track.title}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 truncate">
              {track.author} · Ch. {activeChapter} of {chaptersCount}
            </p>
          </div>
        </div>

        {/* Cross-Device Sync Status in Connected Mode */}
        {isConnected && (
          <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between text-[11px] font-mono-tech text-emerald-700 dark:text-[#00E676]">
            <span className="flex items-center gap-1.5">
              <RefreshCw className="w-3 h-3" />
              Cross-Device Position Sync Active
            </span>
            <span>{track.cachedLocally ? 'Cached Offline' : 'Direct HLS Stream'}</span>
          </div>
        )}

        {/* Glowing Audio Waveform Visualizer */}
        <div
          className="h-16 rounded-xl bg-slate-900/5 dark:bg-[#090D1C]/80 border border-slate-200 dark:border-[#22263F] px-3 flex items-center justify-between gap-1"
          aria-label="Audio waveform visualizer"
        >
          {WAVEFORM_BARS.map((height, i) => {
            const pctPos = i / WAVEFORM_BARS.length;
            const played = pctPos <= currentSec / totalSec;
            return (
              <div
                key={i}
                className={`flex-1 rounded-full transition-all duration-300 ${
                  played
                    ? 'bg-gradient-to-t from-[#00E676] to-[#00F2FE] shadow-[0_0_8px_rgba(0,242,254,0.45)]'
                    : 'bg-slate-300 dark:bg-[#2A325C]'
                }`}
                style={{
                  height: `${
                    isThisPlaying
                      ? Math.max(
                          18,
                          (height + ((i * 19 + Math.floor(currentSec * 7)) % 35)) % 92
                        )
                      : Math.max(16, Math.round(height * 0.65))
                  }%`,
                }}
              />
            );
          })}
        </div>

        {/* Interactive Scrubber */}
        <div className="space-y-1.5">
          <input
            type="range"
            min={0}
            max={totalSec}
            value={currentSec}
            onChange={(e) => onSeek(track.id, Number(e.target.value))}
            aria-label="Audiobook timeline scrubber"
            className="w-full nocturne-range"
          />
          <div className="flex justify-between text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
            <span>{formatTimecode(currentSec)}</span>
            <span>-{formatTimecode(Math.max(0, totalSec - currentSec))}</span>
          </div>
        </div>

        {/* Transport Controls */}
        <div className="flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={() => onSkip(-15)}
            aria-label="Skip back 15 seconds"
            className="min-w-[48px] min-h-[48px] rounded-2xl glass-panel flex flex-col items-center justify-center text-slate-700 dark:text-slate-200 hover:border-cyan-500 dark:hover:border-[#00F2FE] cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span className="text-[9px] font-mono-tech mt-0.5">15s</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (player.activeBookId !== track.id) {
                onSelectTrack(track.id, true);
              } else {
                onTogglePlay();
              }
            }}
            aria-label={isThisPlaying ? 'Pause audiobook' : 'Play audiobook'}
            className="w-16 h-16 rounded-full grad-emerald text-slate-950 flex items-center justify-center shadow-[0_0_26px_rgba(0,230,118,0.45)] active:scale-95 transition-transform cursor-pointer"
          >
            {isThisPlaying ? (
              <Pause className="w-7 h-7 fill-slate-950" />
            ) : (
              <Play className="w-7 h-7 fill-slate-950 ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onSkip(15)}
            aria-label="Skip forward 15 seconds"
            className="min-w-[48px] min-h-[48px] rounded-2xl glass-panel flex flex-col items-center justify-center text-slate-700 dark:text-slate-200 hover:border-cyan-500 dark:hover:border-[#00F2FE] cursor-pointer"
          >
            <RotateCw className="w-4 h-4" />
            <span className="text-[9px] font-mono-tech mt-0.5">15s</span>
          </button>
        </div>

        {/* Secondary Player Controls */}
        <div className="grid grid-cols-4 gap-2">
          <button
            type="button"
            onClick={cycleSpeed}
            className="min-h-[44px] rounded-xl glass-panel flex flex-col items-center justify-center text-slate-700 dark:text-slate-200 hover:border-cyan-500 dark:hover:border-[#00F2FE] cursor-pointer"
          >
            <span className="text-xs font-mono-tech font-bold text-cyan-600 dark:text-[#00F2FE]">
              {player.playbackRate.toFixed(player.playbackRate % 1 === 0 ? 1 : 2)}x
            </span>
            <span className="text-[10px] text-slate-500 dark:text-slate-400">Speed</span>
          </button>

          <button
            type="button"
            onClick={() => setShowSleepMenu((v) => !v)}
            className={`min-h-[44px] rounded-xl glass-panel flex flex-col items-center justify-center cursor-pointer ${
              player.sleepTimerMinutes !== null
                ? 'border-violet-500/70 text-violet-600 dark:text-[#C084FC]'
                : 'text-slate-700 dark:text-slate-200 hover:border-cyan-500'
            }`}
          >
            <Moon className="w-4 h-4" />
            <span className="text-[10px] font-mono-tech mt-0.5">
              {player.sleepTimerRemainingSec
                ? `${Math.ceil(player.sleepTimerRemainingSec / 60)}m`
                : 'Sleep'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowChapters((v) => !v)}
            className={`min-h-[44px] rounded-xl glass-panel flex flex-col items-center justify-center cursor-pointer ${
              showChapters
                ? 'border-cyan-500/70 text-cyan-600 dark:text-[#00F2FE]'
                : 'text-slate-700 dark:text-slate-200 hover:border-cyan-500'
            }`}
          >
            <ListMusic className="w-4 h-4" />
            <span className="text-[10px] mt-0.5">Chapters</span>
          </button>

          <button
            type="button"
            onClick={handleAddBookmark}
            className="min-h-[44px] rounded-xl glass-panel flex flex-col items-center justify-center text-slate-700 dark:text-slate-200 hover:border-emerald-500 dark:hover:border-[#00E676] cursor-pointer"
          >
            <Bookmark className="w-4 h-4" />
            <span className="text-[10px] mt-0.5">Clip</span>
          </button>
        </div>

        {/* Sleep Timer Options */}
        {showSleepMenu && (
          <div className="p-3 rounded-xl bg-slate-100/80 dark:bg-[#0D1122] border border-slate-200 dark:border-[#22263F] space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200">
              <span>Sleep Timer</span>
              <button
                type="button"
                onClick={() => setShowSleepMenu(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'Off', val: null },
                { label: '15m', val: 15 },
                { label: '30m', val: 30 },
                { label: '45m', val: 45 },
                { label: '60m', val: 60 },
              ].map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => {
                    onSetSleepTimer(opt.val);
                    setShowSleepMenu(false);
                  }}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-mono-tech cursor-pointer border ${
                    player.sleepTimerMinutes === opt.val
                      ? 'bg-violet-500/20 border-violet-500 text-violet-700 dark:text-[#D8B4FE]'
                      : 'border-slate-300 dark:border-[#2D3359] text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Chapter Picker */}
        {showChapters && (
          <div className="max-h-48 overflow-y-auto rounded-xl bg-slate-100/80 dark:bg-[#0D1122] border border-slate-200 dark:border-[#22263F] divide-y divide-slate-200 dark:divide-[#1D223D]">
            {Array.from({ length: Math.min(chaptersCount, 12) }, (_, idx) => {
              const chNum = idx + 1;
              const isCurrent = chNum === activeChapter;
              return (
                <button
                  key={chNum}
                  type="button"
                  onClick={() => onSelectChapter(track.id, chNum)}
                  className={`w-full px-3 py-2.5 text-left flex items-center justify-between text-xs cursor-pointer transition-colors ${
                    isCurrent
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-[#00E676] font-semibold'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-white/40 dark:hover:bg-[#161B36]'
                  }`}
                >
                  <span>Chapter {String(chNum).padStart(2, '0')}</span>
                  <span className="font-mono-tech text-[11px] opacity-80">
                    {formatTimecode(((chNum - 1) / chaptersCount) * totalSec)}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {trackBookmarks.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <p className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
              Saved Timestamps
            </p>
            <div className="flex flex-wrap gap-1.5">
              {trackBookmarks.map((bm, i) => (
                <button
                  key={`${bm.sec}-${i}`}
                  type="button"
                  onClick={() => onSeek(track.id, bm.sec)}
                  className="px-2.5 py-1 rounded-lg bg-emerald-500/12 border border-emerald-500/40 text-[11px] font-mono-tech text-emerald-700 dark:text-[#00E676] cursor-pointer"
                >
                  {bm.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5 pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900 dark:text-white">
            Audiobooks ·{' '}
            <span className="font-mono-tech text-emerald-600 dark:text-[#00E676]">
              {visibleAudiobooks.length}
            </span>{' '}
            {visibleAudiobooks.length === 1 ? 'Title' : 'Titles'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {isConnected
              ? 'Streaming Audiobookshelf library + local cached M4B files'
              : 'On-Device M4B audiobooks'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setImportOpen(true)}
          className="min-h-[40px] px-3.5 py-2 rounded-xl grad-emerald text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
          <span>Import M4B</span>
        </button>
      </div>

      {/* Standalone Mode Audiobookshelf Promo Glass Banner */}
      {!isConnected && (
        <section className="glass-panel rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-violet-500/40">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-violet-500/20 text-violet-600 dark:text-[#C084FC] flex items-center justify-center shrink-0">
              <Zap className="w-4 h-4" />
            </div>
            <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              Connect <span className="font-bold">Power of Simple</span> to stream your full
              Audiobookshelf library without using phone storage.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenConnectModal}
            className="min-h-[38px] px-4 py-1.5 rounded-xl grad-violet text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
          >
            Connect Server
          </button>
        </section>
      )}

      {/* Search */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search audiobooks, narrators, or series..."
          aria-label="Search audiobooks"
          className="w-full min-h-[44px] pl-10 pr-10 rounded-xl glass-panel-elevated text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 dark:focus:border-[#00E676]"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-3" aria-busy="true">
          {[1, 2, 3].map((n) => (
            <div key={n} className="glass-panel rounded-2xl p-4 h-32 animate-pulse" />
          ))}
        </div>
      ) : visibleAudiobooks.length === 0 ? (
        <div className="glass-panel rounded-2xl p-10 text-center space-y-3">
          <Headphones className="w-8 h-8 mx-auto text-slate-400" />
          <p className="text-base font-semibold text-slate-900 dark:text-white">
            No audiobooks on this device yet
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
            Import a local M4B audiobook file or connect Power of Simple to stream from Audiobookshelf.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="min-h-[40px] px-4 py-2 rounded-xl grad-emerald text-slate-950 text-xs font-bold cursor-pointer"
            >
              + Import M4B
            </button>
            {!isConnected && (
              <button
                type="button"
                onClick={onOpenConnectModal}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-violet-500/60 text-violet-600 dark:text-[#C084FC] text-xs font-semibold cursor-pointer"
              >
                Connect Server
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Recently Played Horizontal Carousel */}
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold tracking-wider text-slate-500 dark:text-slate-400">
              Recently Played
            </h2>
            <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
              {visibleAudiobooks.map((book) => {
                const isCurrent = player.activeBookId === book.id;
                const isPlaying = isCurrent && player.isPlaying;
                return (
                  <button
                    key={book.id}
                    type="button"
                    onClick={() => onSelectTrack(book.id, true)}
                    className={`w-48 shrink-0 glass-panel rounded-2xl p-3 text-left flex items-center gap-3 transition-all cursor-pointer ${
                      isCurrent
                        ? 'border-emerald-500 dark:border-[#00E676] shadow-[0_0_18px_rgba(0,230,118,0.2)]'
                        : 'hover:border-cyan-500/60'
                    }`}
                  >
                    <div className="relative w-12 h-14 rounded-lg overflow-hidden shrink-0">
                      <BookCover
                        theme={book.coverTheme}
                        title={book.title}
                        compact
                        className="w-full h-full"
                      />
                      <span className="absolute inset-0 bg-black/35 flex items-center justify-center">
                        {isPlaying ? (
                          <Volume2 className="w-4 h-4 text-[#00E676]" />
                        ) : (
                          <Play className="w-4 h-4 text-white fill-white" />
                        )}
                      </span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {book.title}
                      </p>
                      <p className="text-[10px] font-mono-tech text-emerald-600 dark:text-[#00E676] mt-0.5">
                        {formatTimecode(book.currentSeconds ?? 0)}
                      </p>
                      <div className="mt-1.5 h-1 rounded-full bg-slate-200 dark:bg-[#1E2447] overflow-hidden">
                        <div
                          className="h-full grad-emerald"
                          style={{ width: `${Math.max(book.progress, 5)}%` }}
                        />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Master-Detail Split on Tablet */}
          <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1.25fr)_minmax(320px,1fr)] gap-5 items-start">
            {/* Audio Cards List */}
            <div className="space-y-3">
              {filtered.map((book) => {
                const isCurrent = player.activeBookId === book.id;
                const isPlaying = isCurrent && player.isPlaying;
                const totalSec = book.durationSeconds ?? 36000;
                const curSec = book.currentSeconds ?? 0;

                return (
                  <article
                    key={book.id}
                    className={`glass-panel rounded-2xl p-4 space-y-3 transition-colors ${
                      isCurrent
                        ? 'border-emerald-500/75 dark:border-[#00E676]/75 shadow-[0_0_20px_rgba(0,230,118,0.14)]'
                        : 'hover:border-cyan-500/50'
                    }`}
                  >
                    <div className="flex items-start gap-3.5">
                      <BookCover
                        theme={book.coverTheme}
                        title={book.title}
                        author={book.author}
                        compact
                        className="w-16 h-20 rounded-xl shrink-0 border border-white/15"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectTrack(book.id, false)}
                            className="text-left min-w-0 cursor-pointer"
                          >
                            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                              {book.title}
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {book.author} · {book.durationLabel}
                            </p>
                          </button>

                          {/* Stream vs Cached Offline Indicator */}
                          <span
                            className={`text-[10px] font-mono-tech font-semibold inline-flex items-center gap-1 shrink-0 ${
                              book.cachedLocally
                                ? 'text-emerald-600 dark:text-[#00E676]'
                                : 'text-violet-600 dark:text-[#C084FC]'
                            }`}
                          >
                            {book.cachedLocally ? (
                              <>
                                <Smartphone className="w-3 h-3" />
                                <span>Cached Offline</span>
                              </>
                            ) : (
                              <>
                                <Cloud className="w-3 h-3" />
                                <span>Stream</span>
                              </>
                            )}
                          </span>
                        </div>

                        <p className="text-[11px] font-mono-tech text-cyan-600 dark:text-[#00F2FE] mt-1">
                          {isPlaying ? 'Playing' : 'Paused'} · Ch. {book.currentChapter ?? 1}
                        </p>

                        <div className="mt-2.5 flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (isCurrent) {
                                onTogglePlay();
                              } else {
                                onSelectTrack(book.id, true);
                              }
                            }}
                            aria-label={
                              isPlaying ? `Pause ${book.title}` : `Play ${book.title}`
                            }
                            className="min-w-[38px] min-h-[38px] rounded-xl grad-emerald text-slate-950 flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-transform"
                          >
                            {isPlaying ? (
                              <Pause className="w-4 h-4 fill-slate-950" />
                            ) : (
                              <Play className="w-4 h-4 fill-slate-950 ml-0.5" />
                            )}
                          </button>

                          <div className="flex-1 h-7 flex items-center gap-[3px]">
                            {WAVEFORM_BARS.slice(0, 18).map((h, i) => (
                              <span
                                key={i}
                                className={`flex-1 rounded-full transition-all duration-300 ${
                                  i / 18 <= curSec / totalSec
                                    ? 'bg-cyan-500 dark:bg-[#00F2FE]'
                                    : 'bg-slate-300 dark:bg-[#2A325C]'
                                }`}
                                style={{
                                  height: `${
                                    isPlaying
                                      ? Math.max(
                                          20,
                                          (h + ((i * 13 + Math.floor(curSec * 5)) % 40)) % 95
                                        )
                                      : Math.max(20, Math.round(h * 0.6))
                                  }%`,
                                }}
                              />
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="h-1 rounded-full bg-slate-200 dark:bg-[#1E2447] overflow-hidden">
                        <div
                          className="h-full grad-emerald"
                          style={{
                            width: `${Math.min(100, Math.round((curSec / totalSec) * 100))}%`,
                          }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-mono-tech text-slate-500 dark:text-slate-400">
                        <span>{formatTimecode(curSec)}</span>
                        <span>
                          {book.format} · {book.bitrate ?? '128kbps'}
                        </span>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="md:sticky md:top-4">
              {activeTrack ? (
                renderPlayerPanel(activeTrack)
              ) : (
                <div className="glass-panel rounded-2xl p-8 text-center text-sm text-slate-400">
                  <Headphones className="w-8 h-8 mx-auto mb-2 opacity-60" />
                  Select an audiobook to launch the player.
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Import Audiobook Modal */}
      {importOpen && (
        <div
          className="fixed inset-0 z-50 pt-safe pb-safe flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          onClick={() => setImportOpen(false)}
        >
          <form
            onSubmit={handleImportSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md glass-panel-elevated rounded-2xl p-5 space-y-4 border border-emerald-500/40"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Import Local M4B Audiobook
              </h2>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Audiobook Title
                </label>
                <input
                  type="text"
                  required
                  value={impTitle}
                  onChange={(e) => setImpTitle(e.target.value)}
                  placeholder="e.g. Leviathan Wakes (Unabridged)"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#00E676]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Author / Narrator
                </label>
                <input
                  type="text"
                  required
                  value={impAuthor}
                  onChange={(e) => setImpAuthor(e.target.value)}
                  placeholder="e.g. James S.A. Corey"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#00E676]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Duration (Hours)
                </label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={impHours}
                  onChange={(e) => setImpHours(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-sm font-mono-tech text-slate-900 dark:text-white focus:outline-none focus:border-[#00E676]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-[#2D3359] text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 rounded-xl grad-emerald text-slate-950 text-xs font-bold cursor-pointer"
              >
                Add to Device Audio
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
