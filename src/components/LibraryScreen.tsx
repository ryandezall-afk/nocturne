import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cloud,
  CloudDownload,
  FileUp,
  HardDrive,
  Headphones,
  Layers,
  List,
  Loader2,
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  Search,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import {
  ConnectionMode,
  CoverTheme,
  FileFormat,
  LibraryBook,
  SeriesCollection,
} from '../types/nocturne';
import {
  fetchAdapterChapters,
  fetchKavitaSeriesChapters,
  fetchKomgaSeriesChapters,
  fetchMangaDexChapters,
} from '../services/api';
import { getVaultBlob } from '../services/localVault';
import { parseEpubBlob } from '../services/archiveParser';
import { getBuiltinAdapter } from '../services/sources/registry';
import { BookCover } from './BookCover';

interface LibraryChapterRow {
  id: string;
  title: string;
  chapterNumber?: string;
  url?: string;
  mangadexChapterId?: string;
}

interface LibraryScreenProps {
  connectionMode: ConnectionMode;
  isLoading: boolean;
  books: LibraryBook[];
  series: SeriesCollection[];
  onOpenBook: (book: LibraryBook) => void;
  onOpenBookAtChapter?: (
    book: LibraryBook,
    chapter: { id: string; title: string; url?: string; chapterIndex?: number; mangadexChapterId?: string }
  ) => void;
  onPlayAudio: (book: LibraryBook) => void;
  onImportFile: (input: {
    title: string;
    author: string;
    format: FileFormat;
    sizeMb?: number;
    coverTheme?: CoverTheme;
    file?: File;
  }) => Promise<void>;
  onTogglePinOffline: (bookId: string) => void;
  onDownloadForOffline?: (book: LibraryBook) => void;
  onRemoveDownloadKeepInLibrary?: (bookId: string) => void;
  onMarkFinished: (bookId: string) => void;
  onSyncLibrary: () => void;
  onOpenConnectModal: () => void;
}

type LibrarySegment = 'all' | 'series' | 'in-progress' | 'finished' | 'manga';
type LocationFilter = 'all' | 'device' | 'server';

export const LibraryScreen: React.FC<LibraryScreenProps> = ({
  connectionMode,
  isLoading,
  books,
  series,
  onOpenBook,
  onOpenBookAtChapter,
  onPlayAudio,
  onImportFile,
  onTogglePinOffline,
  onDownloadForOffline,
  onRemoveDownloadKeepInLibrary,
  onMarkFinished,
  onSyncLibrary,
  onOpenConnectModal,
}) => {
  const isConnected = connectionMode === 'connected';
  const [segment, setSegment] = useState<LibrarySegment>('all');
  const [locationFilter, setLocationFilter] = useState<LocationFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBookId, setSelectedBookId] = useState<string>(books[0]?.id ?? '');
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [expandedSeriesId, setExpandedSeriesId] = useState<string | null>(
    series[0]?.id ?? null
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [chaptersCache, setChaptersCache] = useState<
    Record<string, { loading: boolean; chapters: LibraryChapterRow[] }>
  >({});

  // Import File form state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newAuthor, setNewAuthor] = useState('');
  const [newFormat, setNewFormat] = useState<FileFormat>('EPUB');
  const [newSizeMb, setNewSizeMb] = useState<number | undefined>(undefined);
  const [newTheme, setNewTheme] = useState<CoverTheme>('children-time');
  const [pickedFileName, setPickedFileName] = useState<string | null>(null);
  const [pickedFile, setPickedFile] = useState<File | undefined>(undefined);

  // Books visible in current connection mode — strictly readable formats only (never audiobooks)
  const modeVisibleBooks = useMemo(() => {
    const readableOnly = books.filter(
      (b) => b.kind !== 'audiobook' && b.format !== 'M4B' && b.format !== 'MP3'
    );
    if (isConnected) return readableOnly;
    return readableOnly.filter(
      (b) =>
        b.cachedLocally ||
        b.location === 'local' ||
        b.location === 'both' ||
        b.location === 'stream' ||
        b.storageMode === 'stream'
    );
  }, [books, isConnected]);

  const filteredBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return modeVisibleBooks.filter((b) => {
      if (isConnected && locationFilter === 'device' && !b.cachedLocally) return false;
      if (
        isConnected &&
        locationFilter === 'server' &&
        b.location !== 'server' &&
        b.location !== 'both'
      ) {
        return false;
      }
      if (segment === 'in-progress' && !(b.progress > 0 && b.progress < 100)) return false;
      if (segment === 'finished' && b.progress < 100) return false;
      if (segment === 'manga' && b.kind !== 'manga') return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q) ||
        b.format.toLowerCase().includes(q)
      );
    });
  }, [modeVisibleBooks, isConnected, locationFilter, segment, searchQuery]);

  const selectedBook = useMemo(
    () =>
      modeVisibleBooks.find((b) => b.id === selectedBookId) ??
      filteredBooks[0] ??
      modeVisibleBooks[0],
    [modeVisibleBooks, selectedBookId, filteredBooks]
  );

  // Hydrate chapter list for the currently selected library book (Manga, Light Novels, or EPUB TOC)
  useEffect(() => {
    if (!selectedBook) return;
    const book = selectedBook;
    if (chaptersCache[book.id]) return;

    if (book.chapters && book.chapters.length > 0) {
      setChaptersCache((prev) => ({
        ...prev,
        [book.id]: {
          loading: false,
          chapters: book.chapters!.map((c, idx) => ({
            id: c.id,
            title: c.title || `Chapter ${idx + 1}`,
            chapterNumber: String(idx + 1),
          })),
        },
      }));
      return;
    }

    const adapter = book.sourceId ? getBuiltinAdapter(book.sourceId) : undefined;
    const canFetchRemoteChapters =
      Boolean(book.mangadexMangaId) ||
      Boolean(book.komgaSeriesId) ||
      Boolean(book.kavitaSeriesId) ||
      Boolean(adapter?.getChapters);
    const canInspectLocalEpub = book.cachedLocally && book.format === 'EPUB';

    if (!canFetchRemoteChapters && !canInspectLocalEpub) {
      setChaptersCache((prev) => ({ ...prev, [book.id]: { loading: false, chapters: [] } }));
      return;
    }

    let cancelled = false;
    setChaptersCache((prev) => ({ ...prev, [book.id]: { loading: true, chapters: [] } }));

    void (async () => {
      try {
        let rows: LibraryChapterRow[] = [];
        if (book.mangadexMangaId) {
          const chs = await fetchMangaDexChapters(book.mangadexMangaId);
          rows = chs.map((c) => ({
            id: c.id,
            title: c.title,
            chapterNumber: c.chapter,
            mangadexChapterId: c.id,
          }));
        } else if (book.komgaSeriesId) {
          const chs = await fetchKomgaSeriesChapters(book.komgaSeriesId);
          rows = chs.map((c, idx) => ({
            id: c.id,
            title: c.title,
            chapterNumber: String(idx + 1),
          }));
        } else if (book.kavitaSeriesId) {
          const chs = await fetchKavitaSeriesChapters(book.kavitaSeriesId);
          rows = chs.map((c, idx) => ({
            id: c.id,
            title: c.title,
            chapterNumber: String(idx + 1),
          }));
        } else if (adapter?.getChapters) {
          const chs = await fetchAdapterChapters(book);
          rows = chs.map((c, idx) => ({
            id: c.id,
            title: c.title,
            chapterNumber: c.chapterNumber || String(idx + 1),
            url: c.url,
          }));
        } else if (canInspectLocalEpub) {
          const blob = await getVaultBlob(book.id);
          if (blob) {
            const parsed = await parseEpubBlob(blob, book.title);
            parsed.blobUrls.forEach((u) => URL.revokeObjectURL(u));
            rows = parsed.chapters.map((c, idx) => ({
              id: c.id,
              title: c.title || `Chapter ${idx + 1}`,
              chapterNumber: String(idx + 1),
            }));
          }
        }
        if (!cancelled) {
          setChaptersCache((prev) => ({ ...prev, [book.id]: { loading: false, chapters: rows } }));
        }
      } catch {
        if (!cancelled) {
          setChaptersCache((prev) => ({ ...prev, [book.id]: { loading: false, chapters: [] } }));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedBook?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleRefresh = () => {
    setIsRefreshing(true);
    onSyncLibrary();
    window.setTimeout(() => setIsRefreshing(false), 650);
  };

  const handleSelectBook = (book: LibraryBook) => {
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
    if (ext === 'EPUB' || ext === 'PDF' || ext === 'CBZ' || ext === 'CBR') {
      setNewFormat(ext);
    }
    const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ');
    if (!newTitle) setNewTitle(cleanName);
    if (!newAuthor) setNewAuthor('Local Import');
    setNewSizeMb(Math.max(0.1, +(file.size / (1024 * 1024)).toFixed(2)));
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newAuthor.trim()) return;
    await onImportFile({
      title: newTitle.trim(),
      author: newAuthor.trim(),
      format: newFormat,
      sizeMb: newSizeMb,
      coverTheme: newTheme,
      file: pickedFile,
    });
    setNewTitle('');
    setNewAuthor('');
    setPickedFileName(null);
    setPickedFile(undefined);
    setNewSizeMb(undefined);
    setImportModalOpen(false);
  };

  const renderLocationBadge = (book: LibraryBook) => {
    const isOffline = book.storageMode === 'offline' || (book.storageMode !== 'stream' && book.cachedLocally);

    if (isOffline) {
      return (
        <span
          title="Downloaded locally for offline reading"
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/75 backdrop-blur-md border border-cyan-400/50 text-[9px] font-mono-tech text-cyan-200"
        >
          <span aria-hidden="true">📱</span>
          <span>Offline</span>
        </span>
      );
    }

    return (
      <span
        title="Online stream — zero local storage used"
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/75 backdrop-blur-md border border-violet-400/50 text-[9px] font-mono-tech text-violet-200"
      >
        <span aria-hidden="true">☁️</span>
        <span>Online</span>
      </span>
    );
  };

  const renderBookDetail = (book: LibraryBook) => {
    const isManga = book.kind === 'manga';
    const isAudio = book.kind === 'audiobook';
    const isServerItem = book.location === 'server' || book.location === 'both';
    const chState = chaptersCache[book.id];
    const chapterRows = chState?.chapters ?? [];
    const chProgressMap = book.chapterProgress ?? {};

    const getChapterEntry = (row: LibraryChapterRow, idx: number) => {
      const direct =
        chProgressMap[row.id] ||
        (row.url ? Object.values(chProgressMap).find((e) => e.chapterUrl === row.url) : undefined);
      if (direct) return direct;
      // Fallback inference from overall book progress / currentChapter
      const total = chapterRows.length || book.totalChapters || 0;
      const curIdx = (book.currentChapter ?? 1) - 1;
      if (book.progress >= 100) {
        return { chapterId: row.id, progress: 100, completed: true, updatedAt: book.lastOpenedAt };
      }
      if (total > 1 && book.progress > 0 && idx < curIdx) {
        return { chapterId: row.id, progress: 100, completed: true, updatedAt: book.lastOpenedAt };
      }
      return undefined;
    };

    const readCount = chapterRows.filter((r, i) => getChapterEntry(r, i)?.completed).length;
    const inProgressCount = chapterRows.filter((r, i) => {
      const e = getChapterEntry(r, i);
      return e && !e.completed && e.progress > 0;
    }).length;
    const lastChEntry = book.lastReadChapterId ? chProgressMap[book.lastReadChapterId] : undefined;
    const totalChaptersDisplay = chapterRows.length || book.totalChapters || 0;
    const estRemainingMin =
      !isManga && !isAudio && book.progress < 100
        ? Math.max(5, Math.round((book.sizeMb || 1.5) * 90 * ((100 - book.progress) / 100)))
        : 0;
    const estRemainingLabel =
      estRemainingMin >= 60
        ? `~${Math.floor(estRemainingMin / 60)}h ${estRemainingMin % 60}m left`
        : estRemainingMin > 0
          ? `~${estRemainingMin}m left`
          : undefined;

    return (
      <div className="space-y-4">
        <div className="flex gap-3.5">
          <div className="relative w-24 h-34 shrink-0">
            <BookCover
              theme={book.coverTheme}
              title={book.title}
              author={book.author}
              imageUrl={book.coverImageUrl}
              className="w-full h-full rounded-xl border border-cyan-400/40 shadow-[0_10px_28px_rgba(0,0,0,0.45)]"
            />
            <div className="absolute top-1.5 right-1.5">{renderLocationBadge(book)}</div>
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="text-[11px] font-mono-tech text-cyan-600 dark:text-[#00F2FE]">
              {book.format} · {book.durationLabel ? book.durationLabel : book.sizeLabel}
              {book.year > 0 ? ` · ${book.year}` : ''}
            </p>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-tight line-clamp-2">
              {book.title}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 truncate">
              {book.author}
            </p>
            <div className="pt-1 space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tech">
                <span className="text-slate-500 dark:text-slate-400 truncate">
                  {book.lastReadChapterTitle
                    ? `${book.lastReadChapterTitle}${lastChEntry ? ` (${lastChEntry.progress}%)` : ''}`
                    : totalChaptersDisplay > 0
                      ? `Ch. ${book.currentChapter ?? 1} / ${totalChaptersDisplay}`
                      : estRemainingLabel || 'Progress'}
                </span>
                <span className="text-cyan-600 dark:text-[#00F2FE] font-semibold shrink-0">
                  {book.statusLabel}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-[#1E2447] overflow-hidden">
                <div
                  className={
                    isAudio
                      ? 'h-full grad-emerald'
                      : isManga
                      ? 'h-full grad-violet'
                      : 'h-full grad-cyan'
                  }
                  style={{ width: `${Math.max(book.progress, 4)}%` }}
                />
              </div>
              {estRemainingLabel && !isManga && (
                <p className="text-[10px] font-mono-tech text-slate-500 dark:text-slate-400">
                  {estRemainingLabel}
                  {totalChaptersDisplay > 0 ? ` · ${readCount}/${totalChaptersDisplay} chapters read` : ''}
                </p>
              )}
            </div>
          </div>
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3">
          {book.synopsis}
        </p>

        {/* Primary Continue / Launch Action */}
        <div className="grid grid-cols-1 gap-2">
          {isAudio ? (
            <button
              type="button"
              onClick={() => {
                setMobileDetailOpen(false);
                onPlayAudio(book);
              }}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl grad-emerald text-slate-950 font-bold text-sm flex items-center justify-center gap-2 cursor-pointer active:scale-[0.985] transition-transform shadow-[0_6px_22px_rgba(0,230,118,0.28)]"
            >
              <Headphones className="w-4 h-4" />
              <span>{book.progress > 0 ? 'Resume Audiobook' : 'Start Listening'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setMobileDetailOpen(false);
                onOpenBook(book);
              }}
              className={`w-full min-h-[44px] px-4 py-2.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 cursor-pointer active:scale-[0.985] transition-transform ${
                isManga
                  ? 'grad-violet text-white shadow-[0_6px_22px_rgba(127,0,255,0.34)]'
                  : 'grad-cyan text-slate-950 shadow-[0_6px_22px_rgba(0,242,254,0.28)]'
              }`}
            >
              <BookOpen className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {book.progress > 0 && book.progress < 100 && book.lastReadChapterTitle
                  ? `Continue · ${book.lastReadChapterTitle}${lastChEntry ? ` (${lastChEntry.progress}%)` : ''}`
                  : book.progress > 0 && book.progress < 100
                    ? `Continue Reading (${book.progress}%)`
                    : isManga
                      ? 'Start Reading Manga'
                      : `Start Reading (${book.format})`}
              </span>
            </button>
          )}
        </div>

        {/* Chapters / Sections Selector with Per-Chapter Read Status & Progress */}
        {(chState?.loading || chapterRows.length > 0) && (
          <div className="rounded-xl border border-slate-200/80 dark:border-[#22263F] bg-slate-50/60 dark:bg-[#080B19]/75 overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-200/70 dark:border-[#1E2440] flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider font-mono-tech text-slate-600 dark:text-slate-300">
                <List className="w-3.5 h-3.5 text-cyan-500 dark:text-[#00F2FE]" />
                <span>
                  {isManga ? 'Chapters' : 'Table of Contents'} ({chapterRows.length})
                </span>
              </span>
              {chapterRows.length > 0 && (
                <span className="text-[10px] font-mono-tech text-slate-500 dark:text-slate-400">
                  <span className="text-emerald-600 dark:text-[#00E676] font-semibold">
                    {readCount} read
                  </span>
                  {inProgressCount > 0 && (
                    <>
                      {' · '}
                      <span className="text-cyan-600 dark:text-[#00F2FE] font-semibold">
                        {inProgressCount} in progress
                      </span>
                    </>
                  )}
                </span>
              )}
            </div>

            {chState?.loading ? (
              <div className="px-3 py-4 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-500" />
                <span>Loading chapters...</span>
              </div>
            ) : (
              <div className="divide-y divide-slate-200/60 dark:divide-[#1B203A] max-h-56 overflow-y-auto">
                {chapterRows.map((ch, idx) => {
                  const entry = getChapterEntry(ch, idx);
                  const isRead = Boolean(entry?.completed);
                  const isInProgress = Boolean(entry && !entry.completed && entry.progress > 0);
                  const isCurrent =
                    book.lastReadChapterId === ch.id ||
                    (book.lastReadChapterUrl && ch.url && book.lastReadChapterUrl === ch.url);

                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => {
                        setMobileDetailOpen(false);
                        if (onOpenBookAtChapter) {
                          onOpenBookAtChapter(book, {
                            id: ch.id,
                            title: ch.title,
                            url: ch.url,
                            chapterIndex: idx,
                            mangadexChapterId: ch.mangadexChapterId,
                          });
                        } else {
                          onOpenBook(book);
                        }
                      }}
                      className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-cyan-500/10 dark:bg-[#131C3A]'
                          : 'hover:bg-slate-100/80 dark:hover:bg-[#111730]'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {isRead ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 dark:text-[#00E676] shrink-0" />
                          ) : isInProgress ? (
                            <Clock className="w-3.5 h-3.5 text-cyan-500 dark:text-[#00F2FE] shrink-0" />
                          ) : (
                            <span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-600 mx-[3px] shrink-0" />
                          )}
                          <span
                            className={`text-xs truncate ${
                              isRead
                                ? 'text-slate-500 dark:text-slate-400'
                                : 'font-semibold text-slate-800 dark:text-slate-100'
                            }`}
                          >
                            {ch.title}
                          </span>
                        </div>
                        {isInProgress && entry && (
                          <div className="pl-5 flex items-center gap-2">
                            <div className="w-20 h-1 rounded-full bg-slate-200 dark:bg-[#1E2447] overflow-hidden">
                              <div
                                className="h-full grad-cyan"
                                style={{ width: `${entry.progress}%` }}
                              />
                            </div>
                            <span className="text-[10px] font-mono-tech text-cyan-600 dark:text-[#00F2FE]">
                              {entry.progress}%
                              {entry.currentPage && entry.totalPages
                                ? ` · Pg ${entry.currentPage}/${entry.totalPages}`
                                : ''}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tech font-semibold ${
                            isRead
                              ? 'bg-emerald-500/12 text-emerald-700 dark:text-[#00E676]'
                              : isInProgress
                                ? 'bg-cyan-500/12 text-cyan-700 dark:text-[#00F2FE]'
                                : 'bg-slate-200/70 dark:bg-[#192040] text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {isRead ? 'Read' : isInProgress ? `${entry?.progress}%` : 'Unread'}
                        </span>
                        <Play className="w-3 h-3 text-slate-400" />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Secondary Controls: Download for Offline (Online) / Remove Download Keep in Library (Offline) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
              className="min-h-[44px] px-3 py-2 rounded-xl border border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <PinOff className="w-3.5 h-3.5 shrink-0" />
              <span>Remove Download (Keep in Library)</span>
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
              className="min-h-[44px] px-3 py-2 rounded-xl border border-cyan-500/60 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] hover:bg-cyan-500/20 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <CloudDownload className="w-3.5 h-3.5 shrink-0" />
              <span>Download for Offline</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onMarkFinished(book.id)}
            className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 dark:border-[#2D3359] bg-white/60 dark:bg-[#141933] text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 hover:border-emerald-500 dark:hover:border-[#00E676] transition-colors cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-[#00E676]" />
            <span>{book.progress === 100 ? 'Reset Progress' : 'Mark Finished'}</span>
          </button>
        </div>

        {/* Technical Metadata Table */}
        <div className="border-t border-slate-200 dark:border-[#22263F] pt-3.5 space-y-2 text-xs font-mono-tech">
          <div className="flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">Reader Engine</span>
            <span className="text-slate-800 dark:text-slate-200">
              {isManga
                ? 'Engine B · Manga / CBZ'
                : isAudio
                ? 'Audio Hub · M4B'
                : 'Engine A · Reflowable EPUB'}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">Location</span>
            <span className="text-slate-800 dark:text-slate-200">
              {book.cachedLocally && isServerItem && isConnected
                ? 'Pinned Offline + Home Server'
                : book.cachedLocally
                ? 'On-Device Local Vault'
                : 'Home Server (/mnt/media)'}
            </span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4 pb-8">
      {/* Header & Action Row */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900 dark:text-white">
              Library ·{' '}
              <span className="font-mono-tech text-cyan-600 dark:text-[#00F2FE]">
                {modeVisibleBooks.length}
              </span>{' '}
              {modeVisibleBooks.length === 1 ? 'Title' : 'Titles'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isConnected
                ? 'Unified On-Device + Home Server shelf'
                : 'On-Device standalone vault · Import EPUB, PDF, CBZ, or M4B files'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl grad-cyan text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>Import File</span>
            </button>
            <button
              type="button"
              onClick={handleRefresh}
              className="min-h-[40px] px-3 py-2 rounded-xl glass-panel text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 hover:border-cyan-500 dark:hover:border-[#00F2FE] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {isConnected ? (
                <CloudDownload className="w-3.5 h-3.5 text-emerald-500 dark:text-[#00E676]" />
              ) : (
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-[#00F2FE]' : ''}`}
                />
              )}
              <span>{isConnected ? 'Sync' : 'Rescan'}</span>
            </button>
          </div>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search title, author, or format..."
            aria-label="Filter library"
            className="w-full min-h-[44px] pl-10 pr-10 rounded-xl glass-panel-elevated text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-cyan-500 dark:focus:border-[#00F2FE]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Segmented Control */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {(
              [
                { id: 'all', label: 'All Books' },
                { id: 'series', label: 'Series Stacks' },
                { id: 'in-progress', label: 'In Progress' },
                { id: 'finished', label: 'Finished' },
                { id: 'manga', label: 'Manga / CBZ' },
              ] as const
            ).map((tab) => {
              const active = segment === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSegment(tab.id)}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer border ${
                    active
                      ? 'bg-violet-500/15 dark:bg-[#7F00FF]/25 text-violet-700 dark:text-white border-violet-500/70 dark:border-[#A855F7]/80 shadow-[0_0_14px_rgba(127,0,255,0.22)]'
                      : 'bg-white/60 dark:bg-[#12162B]/80 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-[#22263F] hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Connected Mode Location Filter Pills */}
          {isConnected && segment !== 'series' && (
            <div className="flex items-center gap-1 p-1 rounded-xl glass-panel">
              {(
                [
                  { id: 'all', label: 'All Locations' },
                  { id: 'device', label: 'On Device' },
                  { id: 'server', label: 'On Server' },
                ] as const
              ).map((loc) => (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() => setLocationFilter(loc.id)}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    locationFilter === loc.id
                      ? 'bg-cyan-500/20 text-cyan-700 dark:text-[#00F2FE]'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {loc.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Loading Skeleton */}
      {isLoading ? (
        <div className="grid grid-cols-3 lg:grid-cols-4 gap-3" aria-busy="true">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="glass-panel rounded-2xl p-2 space-y-2 animate-pulse">
              <div className="aspect-[3/4] rounded-xl bg-slate-300/35 dark:bg-[#1E2447]" />
              <div className="h-3 w-3/4 rounded bg-slate-300/35 dark:bg-[#1E2447]" />
              <div className="h-2.5 w-1/2 rounded bg-slate-300/25 dark:bg-[#1E2447]" />
            </div>
          ))}
        </div>
      ) : (
        /* Tablet Master-Detail Split Layout */
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1.35fr)_minmax(310px,0.95fr)] gap-5 items-start">
          {/* Left Master Pane */}
          <div>
            {segment === 'series' ? (
              series.length === 0 ? (
                <div className="glass-panel rounded-2xl p-8 text-center space-y-2">
                  <Layers className="w-7 h-7 mx-auto text-slate-400" />
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    No series stacks yet
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Import multi-volume books or connect Power of Simple to group series automatically.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {series.map((col) => {
                    const isExpanded = expandedSeriesId === col.id;
                    const pct = Math.round((col.completedVolumes / col.totalVolumes) * 100);
                    const radius = 22;
                    const circ = 2 * Math.PI * radius;
                    const strokeOffset = circ - (pct / 100) * circ;
                    const linkedVolumes = modeVisibleBooks.filter((b) =>
                      col.volumeIds.includes(b.id)
                    );

                    return (
                      <div
                        key={col.id}
                        className={`glass-panel rounded-2xl p-4 transition-colors ${
                          isExpanded ? 'border-violet-500/70 dark:border-[#A855F7]/70' : ''
                        }`}
                      >
                        <div className="flex items-center gap-4">
                          <div className="relative w-20 h-28 shrink-0 ml-2">
                            <div className="absolute -left-2 top-2 w-full h-full rounded-xl bg-violet-500/20 border border-violet-400/40 -rotate-6" />
                            <div className="absolute -left-1 top-1 w-full h-full rounded-xl bg-cyan-500/20 border border-cyan-400/40 -rotate-3" />
                            <BookCover
                              theme={col.coverTheme}
                              title={col.title}
                              author={col.author}
                              compact
                              className="relative w-full h-full rounded-xl border border-cyan-400/60 shadow-xl"
                            />
                          </div>

                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center gap-1.5 text-[11px] font-mono-tech text-violet-600 dark:text-[#C084FC]">
                              <Layers className="w-3.5 h-3.5" />
                              <span>
                                {col.totalVolumes} Volumes · {col.format}
                              </span>
                            </div>
                            <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                              {col.title}
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {col.author}
                            </p>
                            <button
                              type="button"
                              onClick={() => setExpandedSeriesId(isExpanded ? null : col.id)}
                              className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-cyan-600 dark:text-[#00F2FE] hover:underline cursor-pointer min-h-[32px]"
                            >
                              <span>{isExpanded ? 'Collapse Series' : 'Expand Series'}</span>
                              <ChevronRight
                                className={`w-3.5 h-3.5 transition-transform ${
                                  isExpanded ? 'rotate-90' : ''
                                }`}
                              />
                            </button>
                          </div>

                          <div className="flex flex-col items-center shrink-0">
                            <div className="relative w-14 h-14 flex items-center justify-center">
                              <svg className="w-14 h-14 -rotate-90" viewBox="0 0 56 56">
                                <circle
                                  cx="28"
                                  cy="28"
                                  r={radius}
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="4"
                                  className="text-slate-200 dark:text-[#22263F]"
                                />
                                <circle
                                  cx="28"
                                  cy="28"
                                  r={radius}
                                  fill="none"
                                  stroke="#00F2FE"
                                  strokeWidth="4"
                                  strokeLinecap="round"
                                  strokeDasharray={circ}
                                  strokeDashoffset={strokeOffset}
                                  style={{ filter: 'drop-shadow(0 0 5px rgba(0,242,254,0.65))' }}
                                />
                              </svg>
                              <span className="absolute text-[11px] font-mono-tech font-bold text-slate-900 dark:text-white">
                                {col.completedVolumes}/{col.totalVolumes}
                              </span>
                            </div>
                            <span className="text-[10px] font-mono-tech text-slate-500 dark:text-slate-400 mt-0.5">
                              READ
                            </span>
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="mt-4 pt-3 border-t border-slate-200 dark:border-[#22263F] space-y-2">
                            {linkedVolumes.length === 0 ? (
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                Volumes in this series are archived on your Home Server. Connect Power of Simple to stream or pin them.
                              </p>
                            ) : (
                              linkedVolumes.map((vol, idx) => (
                                <div
                                  key={vol.id}
                                  className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-100/80 dark:bg-[#0E1224]/80 border border-slate-200/80 dark:border-[#22263F]"
                                >
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                      Vol. {vol.seriesOrder ?? idx + 1} — {vol.title}
                                    </p>
                                    <p className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                                      {vol.format} · {vol.sizeLabel} · {vol.statusLabel}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => onOpenBook(vol)}
                                    className="min-h-[36px] px-3 py-1.5 rounded-lg grad-cyan text-slate-950 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                                  >
                                    Open
                                  </button>
                                </div>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )
            ) : filteredBooks.length === 0 ? (
              <div className="glass-panel rounded-2xl p-8 text-center space-y-3">
                <BookOpen className="w-8 h-8 mx-auto text-slate-400" />
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  {modeVisibleBooks.length === 0
                    ? 'Your library shelf is empty'
                    : 'No titles match this shelf filter'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                  Import a local EPUB, PDF, CBZ, or M4B file, or reset your shelf filters.
                </p>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setImportModalOpen(true)}
                    className="min-h-[40px] px-4 py-2 rounded-xl grad-cyan text-slate-950 text-xs font-bold cursor-pointer"
                  >
                    + Import File
                  </button>
                  {(segment !== 'all' || locationFilter !== 'all' || searchQuery) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSegment('all');
                        setLocationFilter('all');
                        setSearchQuery('');
                      }}
                      className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-[#2D3359] text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      Reset Filters
                    </button>
                  )}
                </div>
              </div>
            ) : (
              /* 3-Column Neon Shelf Grid */
              <div className="grid grid-cols-3 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                {filteredBooks.map((book) => {
                  const isSelected = selectedBook?.id === book.id;
                  const isAudio = book.kind === 'audiobook';
                  const isManga = book.kind === 'manga';
                  return (
                    <button
                      key={book.id}
                      type="button"
                      onClick={() => handleSelectBook(book)}
                      className={`group text-left glass-panel rounded-2xl p-2 flex flex-col transition-all cursor-pointer ${
                        isSelected
                          ? 'border-cyan-500 dark:border-[#00F2FE] shadow-[0_0_20px_rgba(0,242,254,0.22)]'
                          : 'hover:border-cyan-500/60 dark:hover:border-[#00F2FE]/60'
                      }`}
                    >
                      <div className="relative aspect-[3/4] w-full rounded-xl overflow-hidden border border-white/15">
                        <BookCover
                          theme={book.coverTheme}
                          title={book.title}
                          author={book.author}
                          imageUrl={book.coverImageUrl}
                          className="w-full h-full group-hover:scale-[1.03] transition-transform duration-200"
                        />
                        {/* Subtle Local vs Server cover badge */}
                        <div className="absolute top-1.5 right-1.5 z-20">
                          {renderLocationBadge(book)}
                        </div>
                      </div>

                      <div className="mt-2 space-y-1 px-0.5">
                        <div className="h-1 rounded-full bg-slate-200 dark:bg-[#1E2447] overflow-hidden">
                          <div
                            className={
                              isAudio
                                ? 'h-full grad-emerald'
                                : isManga
                                ? 'h-full grad-violet'
                                : 'h-full grad-cyan'
                            }
                            style={{ width: `${book.progress === 0 ? 12 : book.progress}%` }}
                          />
                        </div>

                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate pt-0.5">
                          {book.title}
                        </p>

                        <p
                          className={`text-[10px] font-mono-tech font-semibold truncate ${
                            book.progress === 100
                              ? 'text-emerald-600 dark:text-[#00E676]'
                              : isManga
                              ? 'text-violet-600 dark:text-[#C084FC]'
                              : 'text-cyan-600 dark:text-[#00F2FE]'
                          }`}
                        >
                          {book.statusLabel}
                        </p>

                        <p className="text-[10px] font-mono-tech text-slate-500 dark:text-slate-400 truncate">
                          {book.format} · {book.durationLabel ?? book.sizeLabel}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Detail Pane (Persistent on Tablet >= 768px) */}
          <aside className="hidden md:block glass-panel-elevated rounded-2xl p-5 sticky top-4">
            {selectedBook ? (
              renderBookDetail(selectedBook)
            ) : (
              <div className="py-12 text-center text-sm text-slate-400">
                Select a book to inspect metadata or launch a reader.
              </div>
            )}
          </aside>
        </div>
      )}

      {/* Mobile Book Detail Sheet */}
      {mobileDetailOpen && selectedBook && (
        <div
          className="fixed inset-0 z-50 md:hidden pt-safe flex items-end bg-black/65 backdrop-blur-sm"
          onClick={() => setMobileDetailOpen(false)}
        >
          <div
            className="w-full max-h-[86dvh] overflow-y-auto glass-panel-elevated rounded-t-3xl p-5 pb-safe-lg border-t border-cyan-500/40"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-slate-500/60 mx-auto mb-4" />
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-mono-tech text-cyan-600 dark:text-[#00F2FE]">
                Title Inspector
              </span>
              <button
                type="button"
                onClick={() => setMobileDetailOpen(false)}
                aria-label="Close detail sheet"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderBookDetail(selectedBook)}
          </div>
        </div>
      )}

      {/* Import Local File Modal (EPUB, PDF, CBZ/CBR, M4B) */}
      {importModalOpen && (
        <div
          className="fixed inset-0 z-50 pt-safe pb-safe flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          onClick={() => setImportModalOpen(false)}
        >
          <form
            onSubmit={handleImportSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md glass-panel-elevated rounded-2xl p-5 space-y-4 border border-cyan-500/40"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE]" />
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Import Local File
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                aria-label="Close modal"
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Real File Picker Zone */}
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".epub,.pdf,.cbz,.cbr"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full p-4 rounded-xl border border-dashed border-cyan-500/55 bg-cyan-500/8 hover:bg-cyan-500/15 transition-colors flex flex-col items-center justify-center gap-1.5 text-center cursor-pointer"
              >
                <FileUp className="w-5 h-5 text-cyan-600 dark:text-[#00F2FE]" />
                <span className="text-xs font-semibold text-slate-800 dark:text-white">
                  {pickedFileName ?? 'Choose EPUB, PDF, CBZ, or CBR from Device'}
                </span>
                <span className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                  Stored locally in your standalone Nocturne vault
                </span>
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Title
                </label>
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. Children of Time"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Author
                </label>
                <input
                  type="text"
                  required
                  value={newAuthor}
                  onChange={(e) => setNewAuthor(e.target.value)}
                  placeholder="e.g. Adrian Tchaikovsky"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Format
                  </label>
                  <select
                    value={newFormat}
                    onChange={(e) => setNewFormat(e.target.value as FileFormat)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                  >
                    <option value="EPUB">EPUB (Book)</option>
                    <option value="PDF">PDF (Document)</option>
                    <option value="CBZ">CBZ (Manga)</option>
                    <option value="CBR">CBR (Comic)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Cover Palette
                  </label>
                  <select
                    value={newTheme}
                    onChange={(e) => setNewTheme(e.target.value as CoverTheme)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-sm text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                  >
                    <option value="children-time">Emerald Void</option>
                    <option value="expanse">Orbital Cyan</option>
                    <option value="dune">Arrakis Amber</option>
                    <option value="neuromancer">Sprawl Violet</option>
                    <option value="akira">Neo-Tokyo Red</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-[#2D3359] text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 py-2 rounded-xl grad-cyan text-slate-950 text-xs font-bold cursor-pointer"
              >
                Add to Device Vault
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
