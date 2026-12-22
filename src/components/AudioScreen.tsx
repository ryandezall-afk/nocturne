import React, { useMemo, useRef, useState } from 'react';
import {
  FileUp,
  Headphones,
  Pause,
  Play,
  Plus,
  Search,
  Volume2,
  X,
} from 'lucide-react';
import {
  AudioPlayerState,
  ConnectionMode,
  FileFormat,
  LibraryBook,
  QueueItem,
} from '../types/nocturne';
import { isBookOffline } from '../services/librarySync';
import { formatAudioTime } from '../services/audioChapterUtils';
import { BookCover } from './BookCover';
import { AudiobookDetailView } from './AudiobookDetailView';
import type { ServerChapterEntry } from '../services/serverChapterRequests';

interface AudioScreenProps {
  connectionMode: ConnectionMode;
  isLoading: boolean;
  isSignedIn?: boolean;
  audiobooks: LibraryBook[];
  queue?: QueueItem[];
  player: AudioPlayerState;
  onSelectTrack: (bookId: string, autoPlay?: boolean) => void;
  onSelectAudioChapter?: (
    bookId: string,
    chapterIdx: number,
    streamUrl?: string,
    startSeconds?: number,
    resolvedChapters?: { id: string; title: string; start: number; end: number; streamUrl?: string }[]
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
  onDeleteFromLibrary?: (bookId: string) => void | Promise<void>;
  onOpenConnectModal: () => void;
  canSendToServer?: boolean;
  onSendToServer?: (book: LibraryBook, chapters?: ServerChapterEntry[]) => void;
}

type AudioFilterPill = 'all' | 'offline' | 'online' | 'in-progress' | 'finished';

export function formatTimecode(totalSeconds: number): string {
  return formatAudioTime(totalSeconds);
}

export const AudioScreen: React.FC<AudioScreenProps> = ({
  connectionMode,
  isLoading,
  isSignedIn = false,
  audiobooks,
  queue = [],
  player,
  onSelectTrack,
  onSelectAudioChapter,
  onTogglePlay,
  onImportAudiobook,
  onTogglePinOffline,
  onDownloadForOffline,
  onRemoveDownloadKeepInLibrary,
  onDeleteFromLibrary,
  canSendToServer = false,
  onSendToServer,
}) => {
  const isConnected = connectionMode === 'connected';
  const [searchQuery, setSearchQuery] = useState('');
  const [filterPill, setFilterPill] = useState<AudioFilterPill>('all');
  const [selectedBookId, setSelectedBookId] = useState<string>(audiobooks[0]?.id ?? '');
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [impTitle, setImpTitle] = useState('');
  const [impAuthor, setImpAuthor] = useState('');
  const [impHours, setImpHours] = useState('11');
  const [impFormat, setImpFormat] = useState<FileFormat>('M4B');
  const [pickedFile, setPickedFile] = useState<File | undefined>(undefined);
  const [pickedFileName, setPickedFileName] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
        b.storageMode === 'stream' ||
        b.serviceSource === 'audiobookshelf'
    );
  }, [audiobooks, isConnected]);

  // Recently Played: only audiobooks the user has actually started listening to
  const recentlyPlayed = useMemo(
    () =>
      visibleAudiobooks
        .filter(
          (b) =>
            (b.progress ?? 0) > 0 ||
            (b.currentSeconds ?? 0) > 0 ||
            player.activeBookId === b.id
        )
        .sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0))
        .slice(0, 8),
    [visibleAudiobooks, player.activeBookId]
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleAudiobooks.filter((b) => {
      const offline = isBookOffline(b);
      if (filterPill === 'offline' && !offline) return false;
      if (filterPill === 'online' && offline) return false;
      if (filterPill === 'in-progress' && !(b.progress > 0 && b.progress < 100)) return false;
      if (filterPill === 'finished' && b.progress < 100) return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q) ||
        (b.narrator?.toLowerCase().includes(q) ?? false) ||
        b.format.toLowerCase().includes(q)
      );
    });
  }, [visibleAudiobooks, searchQuery, filterPill]);

  const selectedBook = useMemo(
    () =>
      visibleAudiobooks.find((b) => b.id === selectedBookId) ??
      filtered[0] ??
      visibleAudiobooks[0] ??
      null,
    [visibleAudiobooks, selectedBookId, filtered]
  );

  const handleOpenDetail = (book: LibraryBook) => {
    setSelectedBookId(book.id);
    if (window.innerWidth < 768) {
      setMobileDetailOpen(true);
    }
  };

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
    <div className="space-y-4 pb-6">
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
              : 'On-Device & Online M4B / MP3 audiobook library'}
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

      {/* Search Input (matching LibraryScreen.tsx) */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search audiobooks, authors, narrators, or format..."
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

      {/* Filter Pills (matching LibraryScreen.tsx) */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'offline', label: 'Offline' },
            { id: 'online', label: 'Online' },
            { id: 'in-progress', label: 'In Progress' },
            { id: 'finished', label: 'Finished' },
          ] as const
        ).map((pill) => {
          const active = filterPill === pill.id;
          return (
            <button
              key={pill.id}
              type="button"
              onClick={() => setFilterPill(pill.id)}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer border ${
                active
                  ? 'bg-emerald-500/15 dark:bg-[#00E676]/20 text-emerald-700 dark:text-[#00E676] border-emerald-500/70 dark:border-[#00E676]/75 shadow-[0_0_14px_rgba(0,230,118,0.18)]'
                  : 'bg-white/60 dark:bg-[#12162B]/80 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-[#22263F] hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {pill.label}
            </button>
          );
        })}
      </div>

      {isLoading ? (
        <div className="space-y-3" aria-busy="true">
          {[1, 2, 3].map((n) => (
            <div key={n} className="glass-panel rounded-2xl p-3 h-20 animate-pulse" />
          ))}
        </div>
      ) : visibleAudiobooks.length === 0 ? (
        <div className="glass-panel rounded-2xl p-10 text-center space-y-3">
          <Headphones className="w-8 h-8 mx-auto text-slate-400" />
          <p className="text-base font-semibold text-slate-900 dark:text-white">
            No audiobooks in your library yet
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
            Import a local M4B or MP3 audiobook file, or add free audiobooks from the Discover tab.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="min-h-[40px] px-4 py-2 rounded-xl grad-emerald text-slate-950 text-xs font-bold cursor-pointer"
            >
              + Import Audio
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1.35fr)_minmax(310px,0.95fr)] gap-5 items-start">
          {/* Left Master Column */}
          <div className="space-y-5 min-w-0">
            {/* Section 1: Recently Played (only shown when at least one audiobook has been played) */}
            {recentlyPlayed.length > 0 && (
              <section className="space-y-2.5 pb-4 border-b border-slate-200/80 dark:border-[#22263F]">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-bold uppercase tracking-wider font-mono-tech text-slate-500 dark:text-slate-400">
                    Recently Played
                  </h2>
                  <span className="text-[10px] font-mono-tech text-slate-400 dark:text-slate-500">
                    {recentlyPlayed.length} {recentlyPlayed.length === 1 ? 'title' : 'titles'}
                  </span>
                </div>
                <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1">
                  {recentlyPlayed.map((book) => {
                    const isCurrent = player.activeBookId === book.id;
                    const isPlaying = isCurrent && player.isPlaying;
                    return (
                      <div
                        key={book.id}
                        className={`w-48 shrink-0 glass-panel rounded-xl p-2.5 flex items-center gap-2.5 transition-all ${
                          isCurrent
                            ? 'border-emerald-500/80 dark:border-[#00E676]/75 shadow-[0_0_16px_rgba(0,230,118,0.16)]'
                            : 'hover:border-cyan-500/60'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (isCurrent) {
                              onTogglePlay();
                            } else {
                              onSelectTrack(book.id, true);
                            }
                          }}
                          aria-label={isPlaying ? `Pause ${book.title}` : `Resume ${book.title}`}
                          className="relative w-11 h-11 rounded-lg overflow-hidden shrink-0 cursor-pointer"
                        >
                          <BookCover
                            theme={book.coverTheme}
                            title={book.title}
                            author={book.author}
                            imageUrl={book.coverImageUrl}
                            kind="audiobook"
                            enableFallbackLookup
                            compact
                            className="w-full h-full"
                          />
                          <span className="absolute inset-0 bg-black/40 flex items-center justify-center">
                            {isPlaying ? (
                              <Volume2 className="w-4 h-4 text-[#00E676]" />
                            ) : (
                              <Play className="w-3.5 h-3.5 text-white fill-white ml-0.5" />
                            )}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenDetail(book)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {book.title}
                          </p>
                          <p className="text-[10px] font-mono-tech text-emerald-600 dark:text-[#00E676] truncate">
                            Ch. {book.currentChapter ?? 1} · {book.progress}%
                          </p>
                          <div className="mt-1.5 h-1 rounded-full bg-slate-200 dark:bg-[#1E2447] overflow-hidden">
                            <div
                              className="h-full grad-emerald"
                              style={{ width: `${Math.max(book.progress, 4)}%` }}
                            />
                          </div>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Section 2: Audiobook Library (Condensed Cards) */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider font-mono-tech text-slate-500 dark:text-slate-400">
                  Audiobook Library ·{' '}
                  <span className="text-emerald-600 dark:text-[#00E676]">{filtered.length}</span>
                </h2>
              </div>

              {filtered.length === 0 ? (
                <div className="glass-panel rounded-2xl p-8 text-center space-y-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No audiobooks match your current search or filter.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setFilterPill('all');
                    }}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-[#2D3359] text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {filtered.map((book) => {
                    const isSelected = selectedBook?.id === book.id;
                    const isCurrent = player.activeBookId === book.id;
                    const isPlaying = isCurrent && player.isPlaying;
                    const offline = isBookOffline(book);

                    return (
                      <article
                        key={book.id}
                        className={`glass-panel rounded-xl p-2.5 flex items-center gap-3 transition-all ${
                          isSelected
                            ? 'border-emerald-500 dark:border-[#00E676] shadow-[0_0_16px_rgba(0,230,118,0.16)]'
                            : 'hover:border-cyan-500/50'
                        }`}
                      >
                        {/* Tappable main area opens Audiobook Detail Page */}
                        <button
                          type="button"
                          onClick={() => handleOpenDetail(book)}
                          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="relative w-12 h-14 rounded-lg overflow-hidden shrink-0 border border-white/15">
                            <BookCover
                              theme={book.coverTheme}
                              title={book.title}
                              author={book.author}
                              imageUrl={book.coverImageUrl}
                              kind="audiobook"
                              enableFallbackLookup
                              compact
                              className="w-full h-full"
                            />
                            <span
                              title={offline ? 'Offline' : 'Online'}
                              className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/75 text-[9px] leading-tight"
                              aria-label={offline ? 'Offline' : 'Online'}
                            >
                              {offline ? '📱' : '☁️'}
                            </span>
                          </div>

                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                              {book.title}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {book.author}
                            </p>
                            <div className="flex items-center gap-2 pt-0.5">
                              <div className="flex-1 h-1 rounded-full bg-slate-200 dark:bg-[#1E2447] overflow-hidden">
                                <div
                                  className="h-full grad-emerald"
                                  style={{ width: `${Math.max(book.progress ?? 0, 3)}%` }}
                                />
                              </div>
                              <span className="text-[10px] font-mono-tech text-emerald-600 dark:text-[#00E676] shrink-0">
                                {book.progress > 0 ? `${book.progress}%` : book.durationLabel || book.format}
                              </span>
                            </div>
                          </div>
                        </button>

                        {/* Compact Quick-Play Button */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isCurrent) {
                              onTogglePlay();
                            } else {
                              onSelectTrack(book.id, true);
                            }
                          }}
                          aria-label={isPlaying ? `Pause ${book.title}` : `Play ${book.title}`}
                          className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-transform active:scale-95 ${
                            isPlaying
                              ? 'grad-emerald text-slate-950 shadow-[0_0_12px_rgba(0,230,118,0.4)]'
                              : 'bg-emerald-500/12 border border-emerald-500/40 text-emerald-600 dark:text-[#00E676] hover:bg-emerald-500/20'
                          }`}
                        >
                          {isPlaying ? (
                            <Pause className="w-3.5 h-3.5 fill-current" />
                          ) : (
                            <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                          )}
                        </button>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Right Detail Pane (Persistent on Tablet/Desktop >= 768px) */}
          <aside className="hidden md:block glass-panel-elevated rounded-2xl p-5 sticky top-4">
            {selectedBook ? (
              <AudiobookDetailView
                book={selectedBook}
                player={player}
                connectionMode={connectionMode}
                isSignedIn={isSignedIn}
                queue={queue}
                onStartOrContinue={(b) => onSelectTrack(b.id, true)}
                onSelectChapter={(b, idx, streamUrl, startSeconds, resolvedChapters) => {
                  if (onSelectAudioChapter) {
                    onSelectAudioChapter(b.id, idx, streamUrl, startSeconds, resolvedChapters);
                  } else {
                    onSelectTrack(b.id, true);
                  }
                }}
                onDownloadForOffline={onDownloadForOffline}
                onRemoveDownloadKeepInLibrary={onRemoveDownloadKeepInLibrary}
                onTogglePinOffline={onTogglePinOffline}
                onDeleteFromLibrary={onDeleteFromLibrary}
                canSendToServer={canSendToServer}
                onSendToServer={onSendToServer}
              />
            ) : (
              <div className="py-12 text-center text-sm text-slate-400">
                Select an audiobook to view chapters and playback options.
              </div>
            )}
          </aside>
        </div>
      )}

      {/* Mobile Audiobook Detail Sheet */}
      {mobileDetailOpen && selectedBook && (
        <div
          className="fixed inset-0 z-50 md:hidden pt-safe flex items-end bg-black/65 backdrop-blur-sm"
          onClick={() => setMobileDetailOpen(false)}
        >
          <div
            className="w-full max-h-[88dvh] overflow-y-auto glass-panel-elevated rounded-t-3xl p-5 pb-safe-lg border-t border-emerald-500/40"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-slate-500/60 mx-auto mb-4" />
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-mono-tech text-emerald-600 dark:text-[#00E676]">
                Audiobook Details
              </span>
              <button
                type="button"
                onClick={() => setMobileDetailOpen(false)}
                aria-label="Close audiobook details"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <AudiobookDetailView
              book={selectedBook}
              player={player}
              connectionMode={connectionMode}
              isSignedIn={isSignedIn}
              queue={queue}
              onStartOrContinue={(b) => onSelectTrack(b.id, true)}
              onSelectChapter={(b, idx, streamUrl, startSeconds, resolvedChapters) => {
                if (onSelectAudioChapter) {
                  onSelectAudioChapter(b.id, idx, streamUrl, startSeconds, resolvedChapters);
                } else {
                  onSelectTrack(b.id, true);
                }
              }}
              onDownloadForOffline={onDownloadForOffline}
              onRemoveDownloadKeepInLibrary={onRemoveDownloadKeepInLibrary}
              onTogglePinOffline={onTogglePinOffline}
              onDeleteFromLibrary={onDeleteFromLibrary}
              canSendToServer={canSendToServer}
              onSendToServer={onSendToServer}
              onClose={() => setMobileDetailOpen(false)}
            />
          </div>
        </div>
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
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-[#2D3359] text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 py-2 rounded-xl grad-emerald text-slate-950 text-xs font-bold cursor-pointer"
              >
                Import Audiobook
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
