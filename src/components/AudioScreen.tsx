import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Cloud,
  CloudDownload,
  FileUp,
  Headphones,
  List,
  Loader2,
  Pause,
  PinOff,
  Play,
  Plus,
  Search,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import { AudioPlayerState, ConnectionMode, FileFormat, LibraryBook } from '../types/nocturne';
import { fetchAdapterChapters, resolveLibriVoxTracks } from '../services/api';
import { BookCover } from './BookCover';

interface AudioTrackRow {
  id: string;
  title: string;
  start?: number;
  end?: number;
  streamUrl?: string;
  durationLabel?: string;
}

interface AudioScreenProps {
  connectionMode: ConnectionMode;
  isLoading: boolean;
  audiobooks: LibraryBook[];
  player: AudioPlayerState;
  onSelectTrack: (bookId: string, autoPlay?: boolean) => void;
  onSelectAudioChapter?: (
    bookId: string,
    chapterIdx: number,
    streamUrl?: string,
    startSeconds?: number
  ) => void;
  onTogglePlay: () => void;
  onImportAudiobook: (
    title: string,
    author: string,
    durationHours: number,
    file?: File,
    format?: FileFormat
  ) => Promise<void>;
  onTogglePinOffline: (bookId: string) => void;
  onDownloadForOffline?: (book: LibraryBook) => void;
  onRemoveDownloadKeepInLibrary?: (bookId: string) => void;
  onOpenConnectModal: () => void;
}

const WAVEFORM_BARS = [
  24, 48, 72, 36, 84, 62, 30, 92, 56, 44, 78, 96, 42, 68, 88, 34, 60, 76,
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
  onSelectAudioChapter,
  onTogglePlay,
  onImportAudiobook,
  onTogglePinOffline,
  onDownloadForOffline,
  onRemoveDownloadKeepInLibrary,
  onOpenConnectModal,
}) => {
  const isConnected = connectionMode === 'connected';
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'device' | 'stream'>('all');
  const [importOpen, setImportOpen] = useState(false);
  const [impTitle, setImpTitle] = useState('');
  const [impAuthor, setImpAuthor] = useState('');
  const [impHours, setImpHours] = useState('11');
  const [impFormat, setImpFormat] = useState<FileFormat>('M4B');
  const [pickedFile, setPickedFile] = useState<File | undefined>(undefined);
  const [pickedFileName, setPickedFileName] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [expandedAudioId, setExpandedAudioId] = useState<string | null>(null);
  const [tracksCache, setTracksCache] = useState<
    Record<string, { loading: boolean; tracks: AudioTrackRow[] }>
  >({});

  const toggleExpandTracks = (book: LibraryBook) => {
    if (expandedAudioId === book.id) {
      setExpandedAudioId(null);
      return;
    }
    setExpandedAudioId(book.id);
    if (tracksCache[book.id]) return;

    if (book.audioChapters && book.audioChapters.length > 0) {
      setTracksCache((prev) => ({
        ...prev,
        [book.id]: {
          loading: false,
          tracks: book.audioChapters!.map((c) => ({
            id: c.id,
            title: c.title,
            start: c.start,
            end: c.end,
            streamUrl: c.streamUrl,
          })),
        },
      }));
      return;
    }

    setTracksCache((prev) => ({ ...prev, [book.id]: { loading: true, tracks: [] } }));
    void (async () => {
      try {
        let rows: AudioTrackRow[] = [];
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
        if (rows.length === 0 && book.sourceId) {
          const chs = await fetchAdapterChapters(book);
          rows = chs.map((c) => ({
            id: c.id,
            title: c.title,
            streamUrl: c.audioUrl || c.url,
            durationLabel: c.durationLabel,
          }));
        }
        setTracksCache((prev) => ({ ...prev, [book.id]: { loading: false, tracks: rows } }));
      } catch {
        setTracksCache((prev) => ({ ...prev, [book.id]: { loading: false, tracks: [] } }));
      }
    })();
  };

  // Strict Audiobook Library: M4B, MP3, Audiobookshelf, and Online stream audiobooks
  const visibleAudiobooks = useMemo(() => {
    const audioOnly = audiobooks.filter(
      (b) => b.kind === 'audiobook' || b.format === 'M4B' || b.format === 'MP3'
    );
    if (isConnected) return audioOnly;
    return audioOnly.filter(
      (b) =>
        b.cachedLocally ||
        b.location === 'local' ||
        b.location === 'both' ||
        b.location === 'stream' ||
        b.storageMode === 'stream'
    );
  }, [audiobooks, isConnected]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleAudiobooks.filter((b) => {
      if (sourceFilter === 'device' && !b.cachedLocally) return false;
      if (sourceFilter === 'stream' && b.cachedLocally) return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q) ||
        b.format.toLowerCase().includes(q)
      );
    });
  }, [visibleAudiobooks, searchQuery, sourceFilter]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPickedFile(file);
    setPickedFileName(file.name);
    const ext = file.name.split('.').pop()?.toUpperCase();
    if (ext === 'MP3' || ext === 'M4B') {
      setImpFormat(ext);
    }
    const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ');
    if (!impTitle) setImpTitle(cleanName);
    if (!impAuthor) setImpAuthor('Local Import');
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!impTitle.trim() || !impAuthor.trim()) return;
    await onImportAudiobook(
      impTitle.trim(),
      impAuthor.trim(),
      Math.max(1, Number(impHours) || 10),
      pickedFile,
      impFormat
    );
    setImpTitle('');
    setImpAuthor('');
    setPickedFile(undefined);
    setPickedFileName(null);
    setImportOpen(false);
  };

  return (
    <div className="space-y-5 pb-4">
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
              ? 'Streaming Audiobookshelf library + local cached M4B/MP3 files'
              : 'On-Device M4B & MP3 audiobook library'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setImportOpen(true)}
          className="min-h-[40px] px-3.5 py-2 rounded-xl grad-emerald text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
          <span>Import Audio</span>
        </button>
      </div>

      {/* Standalone Mode Power of Simple Banner */}
      {!isConnected && (
        <section className="glass-panel rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-violet-500/40">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-violet-500/20 text-violet-600 dark:text-[#C084FC] flex items-center justify-center shrink-0">
              <Zap className="w-4 h-4" />
            </div>
            <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              Sign in to <span className="font-bold">Power of Simple</span> (no server required) to
              sync your audiobook shelf &amp; listening spot — or link a Home Server for Audiobookshelf streaming.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenConnectModal}
            className="min-h-[38px] px-4 py-1.5 rounded-xl grad-violet text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
          >
            Sign In
          </button>
        </section>
      )}

      {/* Search & Filter Bar */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search audiobooks, narrators, or format..."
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

        {isConnected && (
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'device', label: 'On Device' },
                { id: 'stream', label: 'Stream' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSourceFilter(opt.id)}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer border whitespace-nowrap ${
                  sourceFilter === opt.id
                    ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-700 dark:text-[#00E676]'
                    : 'glass-panel border-transparent text-slate-600 dark:text-slate-400'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-3" aria-busy="true">
          {[1, 2, 3].map((n) => (
            <div key={n} className="glass-panel rounded-2xl p-4 h-28 animate-pulse" />
          ))}
        </div>
      ) : visibleAudiobooks.length === 0 ? (
        <div className="glass-panel rounded-2xl p-10 text-center space-y-3">
          <Headphones className="w-8 h-8 mx-auto text-slate-400" />
          <p className="text-base font-semibold text-slate-900 dark:text-white">
            No audiobooks on this device yet
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
            Import a local M4B/MP3 audiobook file, download one from Discover, or connect Power of
            Simple to stream from Audiobookshelf.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="min-h-[40px] px-4 py-2 rounded-xl grad-emerald text-slate-950 text-xs font-bold cursor-pointer"
            >
              + Import Audio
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
                    onClick={() => {
                      if (isCurrent) {
                        onTogglePlay();
                      } else {
                        onSelectTrack(book.id, true);
                      }
                    }}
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
                        imageUrl={book.coverImageUrl}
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

          {/* Clean Audiobook Library Grid (Player is now the global FloatingAudioPlayer) */}
          {filtered.length === 0 ? (
            <div className="glass-panel rounded-2xl p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No audiobooks match "{searchQuery}".
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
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
                        imageUrl={book.coverImageUrl}
                        compact
                        className="w-16 h-20 rounded-xl shrink-0 border border-white/15"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectTrack(book.id, true)}
                            className="text-left min-w-0 cursor-pointer"
                          >
                            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                              {book.title}
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {book.author} · {book.durationLabel || book.sizeLabel}
                            </p>
                          </button>

                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-mono-tech font-semibold inline-flex items-center gap-1 shrink-0 border ${
                              book.cachedLocally && book.storageMode !== 'stream'
                                ? 'bg-cyan-500/10 border-cyan-500/35 text-cyan-700 dark:text-[#00F2FE]'
                                : 'bg-violet-500/10 border-violet-500/35 text-violet-700 dark:text-[#D8B4FE]'
                            }`}
                          >
                            {book.cachedLocally && book.storageMode !== 'stream' ? (
                              <>
                                <span aria-hidden="true">📱</span>
                                <span>Offline</span>
                              </>
                            ) : (
                              <>
                                <span aria-hidden="true">☁️</span>
                                <span>Online</span>
                              </>
                            )}
                          </span>
                        </div>

                        <p className="text-[11px] font-mono-tech text-cyan-600 dark:text-[#00F2FE] mt-1">
                          {isPlaying ? 'Playing' : isCurrent ? 'Paused' : book.progress >= 100 ? 'Finished' : book.progress > 0 ? 'In Progress' : 'Ready'} · Ch.{' '}
                          {book.currentChapter ?? 1}
                          {(book.totalChapters || book.audioChapters?.length)
                            ? ` / ${book.totalChapters || book.audioChapters?.length}`
                            : ''}
                          {book.progress > 0 ? ` · ${book.progress}%` : ''}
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
                            {WAVEFORM_BARS.map((h, i) => (
                              <span
                                key={i}
                                className={`flex-1 rounded-full transition-all duration-300 ${
                                  i / WAVEFORM_BARS.length <= curSec / totalSec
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
                        <span>
                          {formatTimecode(curSec)} / {formatTimecode(totalSec)}
                          {totalSec > curSec ? ` · ${formatTimecode(totalSec - curSec)} left` : ''}
                        </span>
                        <span>
                          {book.format} · {book.bitrate ?? '128kbps'}
                        </span>
                      </div>
                      <div className="pt-1.5 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => toggleExpandTracks(book)}
                          className="min-h-[30px] px-2.5 py-1 rounded-lg border border-slate-300/70 dark:border-[#2D3359] bg-white/60 dark:bg-[#12162B] text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer hover:border-emerald-500/60 transition-colors"
                        >
                          <List className="w-3 h-3 text-emerald-500 dark:text-[#00E676]" />
                          <span>
                            Chapters
                            {(tracksCache[book.id]?.tracks.length || book.audioChapters?.length || book.totalChapters)
                              ? ` (${tracksCache[book.id]?.tracks.length || book.audioChapters?.length || book.totalChapters})`
                              : ''}
                          </span>
                          <ChevronDown
                            className={`w-3 h-3 transition-transform ${
                              expandedAudioId === book.id ? 'rotate-180' : ''
                            }`}
                          />
                        </button>
                        {book.cachedLocally && book.storageMode !== 'stream' ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (onRemoveDownloadKeepInLibrary) {
                                onRemoveDownloadKeepInLibrary(book.id);
                              } else {
                                onTogglePinOffline(book.id);
                              }
                            }}
                            className="min-h-[30px] px-2.5 py-1 rounded-lg border border-amber-500/45 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-amber-500/20 transition-colors"
                          >
                            <PinOff className="w-3 h-3" />
                            <span>Remove Download</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              if (onDownloadForOffline) {
                                onDownloadForOffline(book);
                              } else {
                                onTogglePinOffline(book.id);
                              }
                            }}
                            className="min-h-[30px] px-2.5 py-1 rounded-lg border border-cyan-500/50 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-cyan-500/20 transition-colors"
                          >
                            <CloudDownload className="w-3 h-3" />
                            <span>Download</span>
                          </button>
                        )}
                      </div>

                      {/* Expandable Audiobook Chapters / Tracks List */}
                      {expandedAudioId === book.id && (
                        <div className="mt-2 rounded-xl border border-slate-200/80 dark:border-[#22263F] bg-slate-50/70 dark:bg-[#080B19]/80 divide-y divide-slate-200/60 dark:divide-[#1B203A] max-h-48 overflow-y-auto">
                          {tracksCache[book.id]?.loading ? (
                            <div className="px-3 py-3 flex items-center justify-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-500" />
                              <span>Loading audiobook chapters...</span>
                            </div>
                          ) : (tracksCache[book.id]?.tracks.length ?? 0) === 0 ? (
                            <div className="px-3 py-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                              Single continuous audio file ({book.format} · {formatTimecode(totalSec)}).
                            </div>
                          ) : (
                            tracksCache[book.id]!.tracks.map((tr, idx) => {
                              const curChIdx = (book.currentChapter ?? 1) - 1;
                              const isListened = book.progress >= 100 || idx < curChIdx;
                              const isActiveCh = idx === curChIdx && book.progress < 100;
                              return (
                                <button
                                  key={tr.id}
                                  type="button"
                                  onClick={() => {
                                    if (onSelectAudioChapter) {
                                      onSelectAudioChapter(book.id, idx, tr.streamUrl, tr.start);
                                    } else {
                                      onSelectTrack(book.id, true);
                                    }
                                  }}
                                  className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors ${
                                    isActiveCh
                                      ? 'bg-emerald-500/10 dark:bg-[#0F2422]'
                                      : 'hover:bg-slate-100/80 dark:hover:bg-[#111730]'
                                  }`}
                                >
                                  <div className="min-w-0 flex-1 flex items-center gap-1.5">
                                    {isListened ? (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 dark:text-[#00E676] shrink-0" />
                                    ) : isActiveCh ? (
                                      <Volume2 className="w-3.5 h-3.5 text-emerald-500 dark:text-[#00E676] shrink-0" />
                                    ) : (
                                      <span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-600 mx-[3px] shrink-0" />
                                    )}
                                    <span
                                      className={`truncate ${
                                        isListened
                                          ? 'text-slate-500 dark:text-slate-400'
                                          : 'font-medium text-slate-800 dark:text-slate-100'
                                      }`}
                                    >
                                      {tr.title}
                                    </span>
                                  </div>
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tech font-semibold shrink-0 ${
                                      isListened
                                        ? 'bg-emerald-500/12 text-emerald-700 dark:text-[#00E676]'
                                        : isActiveCh
                                          ? 'bg-cyan-500/12 text-cyan-700 dark:text-[#00F2FE]'
                                          : 'bg-slate-200/70 dark:bg-[#192040] text-slate-500 dark:text-slate-400'
                                    }`}
                                  >
                                    {isListened
                                      ? 'Listened'
                                      : isActiveCh
                                        ? isPlaying
                                          ? 'Playing'
                                          : 'Current'
                                        : tr.durationLabel || (tr.end && tr.start !== undefined ? formatTimecode(tr.end - tr.start) : 'Play')}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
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
                Import Local Audiobook
              </h2>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".m4b,.mp3,audio/*"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full p-4 rounded-xl border border-dashed border-emerald-500/55 bg-emerald-500/8 hover:bg-emerald-500/15 transition-colors flex flex-col items-center justify-center gap-1.5 text-center cursor-pointer"
              >
                <FileUp className="w-5 h-5 text-emerald-500 dark:text-[#00E676]" />
                <span className="text-xs font-semibold text-slate-800 dark:text-white">
                  {pickedFileName ?? 'Choose M4B or MP3 from Device'}
                </span>
                <span className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                  Embedded artwork & duration extracted automatically
                </span>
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
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Format
                  </label>
                  <select
                    value={impFormat}
                    onChange={(e) => setImpFormat(e.target.value as FileFormat)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#00E676]"
                  >
                    <option value="M4B">M4B</option>
                    <option value="MP3">MP3</option>
                  </select>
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
