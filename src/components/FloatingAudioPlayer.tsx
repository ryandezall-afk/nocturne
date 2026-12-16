import React, { useRef, useState } from 'react';
import {
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ListMusic,
  Moon,
  Pause,
  Pin,
  PinOff,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import { AudioPlayerState, ConnectionMode, LibraryBook } from '../types/nocturne';
import {
  computeChapterPlaybackMetrics,
  formatAudioTime,
  getAudioChapters,
  mapChapterScrubberToRawSeconds,
} from '../services/audioChapterUtils';
import { isBookOffline } from '../services/librarySync';
import { BookCover } from './BookCover';

interface FloatingAudioPlayerProps {
  track: LibraryBook;
  player: AudioPlayerState;
  connectionMode: ConnectionMode;
  liveAudioDurationSec?: number;
  onTogglePlay: () => void;
  onSeek: (bookId: string, seconds: number) => void;
  onSkip: (deltaSeconds: number) => void;
  onChangeRate: (rate: number) => void;
  onSetSleepTimer: (minutes: number | null, endOfChapter?: boolean) => void;
  onSelectChapter: (bookId: string, chapterNum: number) => void;
  onStepChapter?: (bookId: string, delta: -1 | 1) => void;
  onTogglePinOffline: (bookId: string) => void;
  onDownloadForOffline?: (book: LibraryBook) => void;
  onRemoveDownloadKeepInLibrary?: (bookId: string) => void;
}

const SPEED_STEPS = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.25, 2.5];
const WAVEFORM_BARS = [
  24, 48, 72, 36, 84, 62, 30, 92, 56, 44, 78, 96, 42, 68, 88, 34, 60, 76, 46, 86, 52, 38, 70, 44,
];

export const FloatingAudioPlayer: React.FC<FloatingAudioPlayerProps> = ({
  track,
  player,
  connectionMode,
  liveAudioDurationSec,
  onTogglePlay,
  onSeek,
  onSkip,
  onChangeRate,
  onSetSleepTimer,
  onSelectChapter,
  onStepChapter,
  onTogglePinOffline,
  onDownloadForOffline,
  onRemoveDownloadKeepInLibrary,
}) => {
  const isConnected = connectionMode === 'connected';
  const [expanded, setExpanded] = useState(false);
  const [showChapters, setShowChapters] = useState(false);
  const [showSleepMenu, setShowSleepMenu] = useState(false);
  const [bookmarks, setBookmarks] = useState<{ bookId: string; sec: number; label: string }[]>([]);
  const touchStartYRef = useRef<number | null>(null);

  const metrics = computeChapterPlaybackMetrics(track, liveAudioDurationSec);
  const chapters = getAudioChapters(track, liveAudioDurationSec);
  const isPlaying = player.activeBookId === track.id && player.isPlaying;
  const isOffline = isBookOffline(track);
  const trackBookmarks = bookmarks.filter((b) => b.bookId === track.id);

  const cycleSpeed = () => {
    const idx = SPEED_STEPS.indexOf(player.playbackRate);
    const next = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length];
    onChangeRate(next);
  };

  const handleAddBookmark = () => {
    const rawSec = mapChapterScrubberToRawSeconds(metrics, metrics.chapterElapsed);
    setBookmarks((prev) => [
      {
        bookId: track.id,
        sec: rawSec,
        label: `Ch. ${metrics.chapterNumber} · ${formatAudioTime(metrics.chapterElapsed)}`,
      },
      ...prev.slice(0, 7),
    ]);
  };

  const handleChapterScrub = (chapterTargetSec: number) => {
    const rawSec = mapChapterScrubberToRawSeconds(metrics, chapterTargetSec);
    onSeek(track.id, rawSec);
  };

  const handlePrevChapter = () => {
    if (onStepChapter) {
      onStepChapter(track.id, -1);
    } else if (metrics.chapterNumber > 1) {
      onSelectChapter(track.id, metrics.chapterNumber - 1);
    } else {
      handleChapterScrub(0);
    }
  };

  const handleNextChapter = () => {
    if (metrics.chapterNumber >= metrics.totalChapters) return;
    if (onStepChapter) {
      onStepChapter(track.id, 1);
    } else {
      onSelectChapter(track.id, metrics.chapterNumber + 1);
    }
  };

  return (
    <>
      {/* DOCKED FLOATING MINI-PLAYER (ACROSS ALL 5 TABS) */}
      <div className="fixed mini-player-safe left-2.5 right-2.5 md:left-[104px] lg:left-[254px] md:right-6 md:bottom-4 z-30 pointer-events-none">
        <div className="pointer-events-auto max-w-2xl md:ml-auto glass-panel-elevated rounded-2xl border border-emerald-500/45 dark:border-[#00E676]/40 shadow-[0_10px_32px_rgba(0,0,0,0.45)] overflow-hidden">
          <div className="px-3 py-2 flex items-center gap-2.5">
            {/* Tap cover/title area to expand */}
            <button
              type="button"
              onClick={() => setExpanded(true)}
              aria-label={`Expand player for ${track.title}`}
              className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
            >
              <BookCover
                theme={track.coverTheme}
                title={track.title}
                author={track.author}
                imageUrl={track.coverImageUrl}
                compact
                className="w-10 h-10 rounded-xl shrink-0 border border-emerald-400/35"
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                  {track.title}
                </p>
                <p className="text-[10px] font-mono-tech text-emerald-600 dark:text-[#00E676] truncate">
                  {metrics.chapterTitle} · {formatAudioTime(metrics.chapterElapsed)} / -{formatAudioTime(metrics.chapterRemaining)}
                </p>
              </div>
            </button>

            {/* 15s Skip Forward */}
            <button
              type="button"
              onClick={() => onSkip(15)}
              aria-label="Skip forward 15 seconds"
              className="w-9 h-9 rounded-xl glass-panel flex flex-col items-center justify-center text-slate-700 dark:text-slate-200 hover:border-emerald-400 shrink-0 cursor-pointer"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span className="text-[8px] font-mono-tech leading-none mt-0.5">15</span>
            </button>

            {/* Play / Pause */}
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause audiobook' : 'Play audiobook'}
              className="w-9 h-9 rounded-full grad-emerald text-slate-950 flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-transform"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 fill-slate-950" />
              ) : (
                <Play className="w-4 h-4 fill-slate-950 ml-0.5" />
              )}
            </button>
          </div>

          {/* Slim Chapter-Scoped Progress Bar */}
          <div className="h-[3px] w-full bg-slate-200/80 dark:bg-[#1A2040]">
            <div
              className="h-full grad-emerald transition-all duration-300"
              style={{ width: `${metrics.chapterProgressPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* EXPANDED FULL-SCREEN / BOTTOM-SHEET AUDIO PLAYER MODAL */}
      {expanded && (
        <div
          className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/75 backdrop-blur-md"
          onClick={() => setExpanded(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            onTouchStart={(e) => {
              touchStartYRef.current = e.touches[0]?.clientY ?? null;
            }}
            onTouchEnd={(e) => {
              const startY = touchStartYRef.current;
              const endY = e.changedTouches[0]?.clientY;
              touchStartYRef.current = null;
              if (startY != null && endY != null && endY - startY > 90) {
                setExpanded(false);
              }
            }}
            className="w-full md:max-w-lg max-h-[94dvh] overflow-y-auto glass-panel-elevated rounded-t-3xl md:rounded-3xl border-t md:border border-emerald-500/35 px-5 pt-3 pb-safe-lg space-y-5 shadow-2xl"
          >
            {/* Swipe-down handle */}
            <div className="w-10 h-1 rounded-full bg-slate-500/60 mx-auto" />

            {/* Modal Top Bar */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setExpanded(false)}
                aria-label="Collapse audio player"
                className="min-w-[40px] min-h-[40px] rounded-xl glass-panel flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-white cursor-pointer"
              >
                <ChevronDown className="w-5 h-5" />
              </button>

              <div className="text-center min-w-0">
                <p className="text-[10px] font-mono-tech uppercase tracking-wider text-emerald-600 dark:text-[#00E676]">
                  Now Playing
                </p>
                <p className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                  {track.format} · {track.bitrate ?? '128kbps'}
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (isOffline && onRemoveDownloadKeepInLibrary) {
                    onRemoveDownloadKeepInLibrary(track.id);
                  } else if (!isOffline && onDownloadForOffline) {
                    onDownloadForOffline(track);
                  } else {
                    onTogglePinOffline(track.id);
                  }
                }}
                className="min-h-[36px] px-2.5 rounded-xl glass-panel text-[10px] font-mono-tech font-semibold text-cyan-600 dark:text-[#00F2FE] flex items-center gap-1 cursor-pointer"
              >
                {isOffline ? (
                  <>
                    <PinOff className="w-3 h-3" />
                    <span>📱 Offline</span>
                  </>
                ) : (
                  <>
                    <Pin className="w-3 h-3" />
                    <span>☁️ Online</span>
                  </>
                )}
              </button>
            </div>

            {/* Large Cover Art */}
            <div className="flex justify-center">
              <BookCover
                theme={track.coverTheme}
                title={track.title}
                author={track.author}
                imageUrl={track.coverImageUrl}
                className="w-48 h-48 sm:w-56 sm:h-56 rounded-2xl border border-emerald-400/35 shadow-[0_18px_48px_rgba(0,0,0,0.55)]"
              />
            </div>

            {/* Title, Active Chapter & Book Progress Subtitle */}
            <div className="text-center space-y-1">
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white leading-snug">
                {track.title}
              </h2>
              <p className="text-xs sm:text-sm font-semibold text-emerald-600 dark:text-[#00E676] truncate px-2">
                {metrics.chapterTitle}
              </p>
              <p className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                Chapter {metrics.chapterNumber} of {metrics.totalChapters} • {metrics.bookProgressPct}% of book
              </p>
            </div>

            <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between text-[11px] font-mono-tech text-emerald-700 dark:text-[#00E676]">
              <span className="flex items-center gap-1.5">
                <RefreshCw className="w-3 h-3" />
                {isConnected ? 'Cross-Device Sync Active' : 'Nocturne Audio Engine'}
              </span>
              <span>
                {isOffline ? '📱 Offline File' : '☁️ Direct Stream (0 B Vault)'}
              </span>
            </div>

            {/* Chapter-Scoped Waveform Visualizer */}
            <div
              className="h-14 rounded-xl bg-slate-900/5 dark:bg-[#090D1C]/80 border border-slate-200 dark:border-[#22263F] px-3 flex items-center justify-between gap-1"
              aria-label="Audio waveform visualizer"
            >
              {WAVEFORM_BARS.map((height, i) => {
                const pctPos = i / WAVEFORM_BARS.length;
                const played = pctPos <= metrics.chapterElapsed / Math.max(1, metrics.chapterDuration);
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
                        isPlaying
                          ? Math.max(
                              18,
                              (height + ((i * 19 + Math.floor(metrics.chapterElapsed * 7)) % 35)) % 92
                            )
                          : Math.max(16, Math.round(height * 0.65))
                      }%`,
                    }}
                  />
                );
              })}
            </div>

            {/* Audible-Style Chapter-Scoped Scrubber */}
            <div className="space-y-1.5">
              <input
                type="range"
                min={0}
                max={metrics.chapterDuration}
                value={metrics.chapterElapsed}
                onChange={(e) => handleChapterScrub(Number(e.target.value))}
                aria-label="Chapter timeline scrubber"
                className="w-full nocturne-range"
              />
              <div className="flex justify-between text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                <span>{formatAudioTime(metrics.chapterElapsed)}</span>
                <span className="opacity-70">{formatAudioTime(metrics.chapterDuration)}</span>
                <span>-{formatAudioTime(metrics.chapterRemaining)}</span>
              </div>
            </div>

            {/* Transport Controls: Prev Chapter, -15s, Play/Pause, +15s, Next Chapter */}
            <div className="flex items-center justify-center gap-3 sm:gap-5">
              <button
                type="button"
                onClick={handlePrevChapter}
                disabled={metrics.chapterNumber <= 1 && metrics.chapterElapsed <= 0}
                aria-label="Previous chapter"
                className="min-w-[44px] min-h-[44px] rounded-xl glass-panel flex items-center justify-center text-slate-700 dark:text-slate-200 hover:border-cyan-500 dark:hover:border-[#00F2FE] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
              >
                <SkipBack className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => onSkip(-15)}
                aria-label="Skip back 15 seconds"
                className="min-w-[50px] min-h-[50px] rounded-2xl glass-panel flex flex-col items-center justify-center text-slate-700 dark:text-slate-200 hover:border-cyan-500 dark:hover:border-[#00F2FE] cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span className="text-[9px] font-mono-tech mt-0.5">15s</span>
              </button>

              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={isPlaying ? 'Pause audiobook' : 'Play audiobook'}
                className="w-16 h-16 rounded-full grad-emerald text-slate-950 flex items-center justify-center shadow-[0_0_26px_rgba(0,230,118,0.45)] active:scale-95 transition-transform cursor-pointer"
              >
                {isPlaying ? (
                  <Pause className="w-7 h-7 fill-slate-950" />
                ) : (
                  <Play className="w-7 h-7 fill-slate-950 ml-0.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => onSkip(15)}
                aria-label="Skip forward 15 seconds"
                className="min-w-[50px] min-h-[50px] rounded-2xl glass-panel flex flex-col items-center justify-center text-slate-700 dark:text-slate-200 hover:border-cyan-500 dark:hover:border-[#00F2FE] cursor-pointer"
              >
                <RotateCw className="w-4 h-4" />
                <span className="text-[9px] font-mono-tech mt-0.5">15s</span>
              </button>

              <button
                type="button"
                onClick={handleNextChapter}
                disabled={metrics.chapterNumber >= metrics.totalChapters}
                aria-label="Next chapter"
                className="min-w-[44px] min-h-[44px] rounded-xl glass-panel flex items-center justify-center text-slate-700 dark:text-slate-200 hover:border-cyan-500 dark:hover:border-[#00F2FE] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
              >
                <SkipForward className="w-4 h-4" />
              </button>
            </div>

            {/* Secondary Controls: Speed, Sleep Timer, Chapters, Clip */}
            <div className="grid grid-cols-4 gap-2">
              <button
                type="button"
                onClick={cycleSpeed}
                className="min-h-[48px] rounded-xl glass-panel flex flex-col items-center justify-center text-slate-700 dark:text-slate-200 hover:border-cyan-500 dark:hover:border-[#00F2FE] cursor-pointer"
              >
                <span className="text-xs font-mono-tech font-bold text-cyan-600 dark:text-[#00F2FE]">
                  {player.playbackRate.toFixed(player.playbackRate % 1 === 0 ? 1 : 2)}x
                </span>
                <span className="text-[10px] text-slate-500 dark:text-slate-400">Speed</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowSleepMenu((v) => !v);
                  setShowChapters(false);
                }}
                className={`min-h-[48px] rounded-xl glass-panel flex flex-col items-center justify-center cursor-pointer ${
                  player.sleepTimerMinutes !== null || player.sleepTimerEndOfChapter
                    ? 'border-violet-500/70 text-violet-600 dark:text-[#C084FC]'
                    : 'text-slate-700 dark:text-slate-200 hover:border-cyan-500'
                }`}
              >
                <Moon className="w-4 h-4" />
                <span className="text-[10px] font-mono-tech mt-0.5">
                  {player.sleepTimerEndOfChapter
                    ? 'End Ch.'
                    : player.sleepTimerRemainingSec
                    ? `${Math.ceil(player.sleepTimerRemainingSec / 60)}m`
                    : 'Sleep'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowChapters((v) => !v);
                  setShowSleepMenu(false);
                }}
                className={`min-h-[48px] rounded-xl glass-panel flex flex-col items-center justify-center cursor-pointer ${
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
                className="min-h-[48px] rounded-xl glass-panel flex flex-col items-center justify-center text-slate-700 dark:text-slate-200 hover:border-emerald-500 dark:hover:border-[#00E676] cursor-pointer"
              >
                <Bookmark className="w-4 h-4" />
                <span className="text-[10px] mt-0.5">Clip</span>
              </button>
            </div>

            {/* Sleep Timer Drawer (including End of Chapter) */}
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
                  <button
                    type="button"
                    onClick={() => {
                      onSetSleepTimer(null, false);
                      setShowSleepMenu(false);
                    }}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-mono-tech cursor-pointer border ${
                      player.sleepTimerMinutes === null && !player.sleepTimerEndOfChapter
                        ? 'bg-violet-500/20 border-violet-500 text-violet-700 dark:text-[#D8B4FE]'
                        : 'border-slate-300 dark:border-[#2D3359] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Off
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSetSleepTimer(null, true);
                      setShowSleepMenu(false);
                    }}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-mono-tech cursor-pointer border ${
                      player.sleepTimerEndOfChapter
                        ? 'bg-violet-500/20 border-violet-500 text-violet-700 dark:text-[#D8B4FE]'
                        : 'border-slate-300 dark:border-[#2D3359] text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    End of Chapter
                  </button>
                  {[15, 30, 45, 60].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => {
                        onSetSleepTimer(mins, false);
                        setShowSleepMenu(false);
                      }}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-mono-tech cursor-pointer border ${
                        player.sleepTimerMinutes === mins && !player.sleepTimerEndOfChapter
                          ? 'bg-violet-500/20 border-violet-500 text-violet-700 dark:text-[#D8B4FE]'
                          : 'border-slate-300 dark:border-[#2D3359] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {mins}m
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Chapters Drawer */}
            {showChapters && (
              <div className="max-h-52 overflow-y-auto rounded-xl bg-slate-100/80 dark:bg-[#0D1122] border border-slate-200 dark:border-[#22263F] divide-y divide-slate-200 dark:divide-[#1D223D]">
                {chapters.map((ch) => {
                  const isCurrent = ch.chapterNumber === metrics.chapterNumber;
                  const isFinished =
                    Boolean(track.chapterProgress?.[ch.id]?.completed) ||
                    track.progress >= 100 ||
                    ch.chapterNumber < metrics.chapterNumber;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => onSelectChapter(track.id, ch.chapterNumber)}
                      className={`w-full px-3 py-2.5 text-left flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors ${
                        isCurrent
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-[#00E676] font-semibold'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-white/40 dark:hover:bg-[#161B36]'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        {isFinished && !isCurrent && (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        )}
                        <span className="truncate">{ch.title}</span>
                      </span>
                      <span className="font-mono-tech text-[11px] opacity-80 shrink-0">
                        {formatAudioTime(ch.duration)}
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
        </div>
      )}
    </>
  );
};
