import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Highlighter,
  List,
  Search,
  Settings2,
  StickyNote,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { BookmarkItem, ChapterProgressEntry, HighlightItem, LibraryBook } from '../types/nocturne';
import { OFFLINE_DICTIONARY } from '../data/mockData';
import { getBookBlobWithDeviceFallback } from '../services/deviceFolder';
import { getChapterBlob } from '../services/localVault';
import { parseEpubBlob } from '../services/archiveParser';
import {
  fetchAdapterChapterHtml,
  fetchAdapterChapters,
  fetchKavitaBookStreamUrl,
  fetchRemoteEpubArrayBuffer,
  streamHtmlChapter,
} from '../services/api';
import { getBuiltinAdapter } from '../services/sources/registry';
import { sanitizeReaderHtml } from '../lib/sanitizeHtml';
import type { SourceChapter } from '../services/sources/types';
import {
  clampPageInChapter,
  computeMultiColumnPageCount,
  formatChapterPageCounter,
  getChapterReadStatus,
  getDefaultEpubReadingMode,
  resolvePagedNavigation,
  stepPageInChapter,
  type EpubReadingMode,
} from '../services/readerUtils';

interface EpubReaderProps {
  book: LibraryBook;
  highlights: HighlightItem[];
  bookmarks: BookmarkItem[];
  onClose: () => void;
  onUpdateProgress: (
    bookId: string,
    progress: number,
    chapterUpdate?: ChapterProgressEntry & { chapterIndex?: number; totalChapters?: number }
  ) => void;
  onAddHighlight: (item: HighlightItem) => void;
  onRemoveHighlight: (id: string) => void;
  onToggleBookmark: (item: BookmarkItem) => void;
  onRecordReadingActivity?: (event: {
    bookId: string;
    secondsDelta?: number;
    pagesTurned?: number;
  }) => void;
}

type ReaderFont = 'serif' | 'sans' | 'dyslexic' | 'mono';
type ReaderTheme = 'obsidian' | 'oled-amber' | 'sepia' | 'paper';
type MarginSize = 'compact' | 'balanced' | 'wide';
type DrawerMode = null | 'contents' | 'bookmarks' | 'annotations' | 'search' | 'settings';

const COLUMN_GAP = 32;

const THEME_STYLES: Record<
  ReaderTheme,
  { bg: string; surface: string; text: string; muted: string; border: string; label: string }
> = {
  obsidian: {
    bg: 'bg-[#0B0D17]',
    surface: 'bg-[#12162B]/95',
    text: 'text-[#E8ECF6]',
    muted: 'text-slate-400',
    border: 'border-[#252B4A]',
    label: 'Midnight Navy',
  },
  'oled-amber': {
    bg: 'bg-black',
    surface: 'bg-[#0D0D0D]/95',
    text: 'text-[#E5C07B]',
    muted: 'text-[#9F8454]',
    border: 'border-[#2A2215]',
    label: 'OLED Amber',
  },
  sepia: {
    bg: 'bg-[#F5EEDB]',
    surface: 'bg-[#EBE0C5]/95',
    text: 'text-[#2E2419]',
    muted: 'text-[#7A6852]',
    border: 'border-[#D8C9A8]',
    label: 'Warm Sepia',
  },
  paper: {
    bg: 'bg-white',
    surface: 'bg-slate-50/95',
    text: 'text-slate-900',
    muted: 'text-slate-500',
    border: 'border-slate-200',
    label: 'Paper Light',
  },
};

const HIGHLIGHT_CLASSES: Record<HighlightItem['color'], string> = {
  cyan: 'bg-cyan-400/20 border-cyan-400/70',
  violet: 'bg-violet-500/25 border-violet-400/70',
  amber: 'bg-amber-400/25 border-amber-400/70',
  emerald: 'bg-emerald-400/20 border-emerald-400/70',
};

export const EpubReader: React.FC<EpubReaderProps> = ({
  book,
  highlights,
  bookmarks,
  onClose,
  onUpdateProgress,
  onAddHighlight,
  onRemoveHighlight,
  onToggleBookmark,
  onRecordReadingActivity,
}) => {
  const [loadedChapters, setLoadedChapters] = useState(book.chapters ?? []);
  const [remoteNovelChapters, setRemoteNovelChapters] = useState<SourceChapter[]>([]);
  const [activeRemoteChapterIdx, setActiveRemoteChapterIdx] = useState<number>(0);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [resolvedAuthor, setResolvedAuthor] = useState(book.author);
  const [isImageHeavyBook, setIsImageHeavyBook] = useState(false);
  const [loadingEpub, setLoadingEpub] = useState(false);
  const [epubError, setEpubError] = useState<string | null>(null);
  const [liveHtmlNav, setLiveHtmlNav] = useState<{ prevUrl?: string; nextUrl?: string } | null>(null);
  const [activeStreamUrl, setActiveStreamUrl] = useState<string | undefined>(
    book.streamUrl || book.sourceUrl
  );
  const blobUrlsRef = useRef<string[]>([]);

  // Active chapter index (for local/streamed multi-chapter EPUBs)
  const [activeChapterIdx, setActiveChapterIdx] = useState<number>(() =>
    Math.max(0, (book.currentChapter ?? 1) - 1)
  );
  // 0-based page index strictly within the current chapter
  const [pageInChapter, setPageInChapter] = useState<number>(0);
  const [totalPagesInChapter, setTotalPagesInChapter] = useState<number>(1);
  const pendingPageTargetRef = useRef<number | 'last' | null>(null);

  // Typography, Zoom & Layout controls — default to LTR horizontal paginated mode
  const [font, setFont] = useState<ReaderFont>('serif');
  const [fontSize, setFontSize] = useState(18);
  const [lineHeight, setLineHeight] = useState(1.7);
  const [zoom, setZoom] = useState(1);
  const [margins, setMargins] = useState<MarginSize>('balanced');
  const [theme, setTheme] = useState<ReaderTheme>('obsidian');
  const [layoutMode, setLayoutMode] = useState<EpubReadingMode>(() =>
    getDefaultEpubReadingMode(book)
  );
  const [hudVisible, setHudVisible] = useState(true);
  const [drawer, setDrawer] = useState<DrawerMode>(null);

  // Viewport measurement for real CSS multi-column chapter pagination
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const columnContentRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLElement | null>(null);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 640,
    height: 520,
  });

  // Smooth horizontal swipe gesture state
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);
  const [dragOffsetX, setDragOffsetX] = useState<number>(0);
  const [isDraggingSwipe, setIsDraggingSwipe] = useState<boolean>(false);

  // Search & annotation state
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedParagraph, setSelectedParagraph] = useState<{
    chapterIndex: number;
    paragraphIndex: number;
    text: string;
  } | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [highlightColor, setHighlightColor] = useState<HighlightItem['color']>('cyan');
  const [dictWord, setDictWord] = useState<string | null>(null);

  const getSavedPageForChapter = useCallback(
    (chapterId?: string, chIdx = 0): number => {
      const map = book.chapterProgress ?? {};
      const entry =
        (chapterId ? map[chapterId] : undefined) || map[`${book.id}-ch-${chIdx + 1}`];
      if (entry && entry.currentPage && entry.currentPage > 1 && !entry.completed) {
        return Math.max(0, entry.currentPage - 1);
      }
      return 0;
    },
    [book.chapterProgress, book.id]
  );

  useEffect(() => {
    setActiveStreamUrl(book.streamUrl || book.sourceUrl);
    setLiveHtmlNav(null);
    setRemoteNovelChapters([]);
    setActiveRemoteChapterIdx(0);
    setActiveChapterIdx(Math.max(0, (book.currentChapter ?? 1) - 1));
    pendingPageTargetRef.current = getSavedPageForChapter(
      book.lastReadChapterId,
      Math.max(0, (book.currentChapter ?? 1) - 1)
    );
  }, [book.id, book.streamUrl, book.sourceUrl, book.currentChapter, book.lastReadChapterId, getSavedPageForChapter]);

  // Lightweight reading session tracker (active time + pages turned)
  const lastTrackedPageRef = useRef<{ chapterIdx: number; page: number } | null>(null);
  const readingActivityCbRef = useRef(onRecordReadingActivity);
  readingActivityCbRef.current = onRecordReadingActivity;

  useEffect(() => {
    let lastTick = Date.now();
    const flush = () => {
      const now = Date.now();
      const deltaSec = Math.floor((now - lastTick) / 1000);
      lastTick = now;
      if (deltaSec > 0 && document.visibilityState !== 'hidden') {
        readingActivityCbRef.current?.({
          bookId: book.id,
          secondsDelta: Math.min(60, deltaSec),
        });
      }
    };
    const interval = window.setInterval(flush, 15000);
    return () => {
      window.clearInterval(interval);
      flush();
    };
  }, [book.id]);

  useEffect(() => {
    const prev = lastTrackedPageRef.current;
    if (prev && prev.chapterIdx === activeChapterIdx && prev.page !== pageInChapter) {
      readingActivityCbRef.current?.({ bookId: book.id, pagesTurned: 1 });
    }
    lastTrackedPageRef.current = { chapterIdx: activeChapterIdx, page: pageInChapter };
  }, [book.id, activeChapterIdx, pageInChapter]);

  // Load EPUB / PDF / Web Novel content
  useEffect(() => {
    let cancelled = false;
    const revokePreviousBlobs = () => {
      blobUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      blobUrlsRef.current = [];
    };

    const hasRichHtml = Boolean(book.chapters?.some((c) => Boolean(c.html)));
    if (book.chapters && book.chapters.length > 0 && hasRichHtml) {
      setLoadedChapters(book.chapters);
      setResolvedAuthor(book.author);
      setIsImageHeavyBook(book.chapters.some((c) => Boolean(c.isImageHeavy)));
      setEpubError(null);
      return () => {
        revokePreviousBlobs();
      };
    }

    setLoadingEpub(true);
    setEpubError(null);
    setPdfBlobUrl(null);
    void (async () => {
      try {
        // 1. Prefer locally downloaded vault file (or Documents/Nocturne fallback) if present
        const blob = await getBookBlobWithDeviceFallback(book);
        if (blob) {
          const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
          const isPdf =
            book.format === 'PDF' ||
            (head.length >= 4 &&
              head[0] === 0x25 &&
              head[1] === 0x50 &&
              head[2] === 0x44 &&
              head[3] === 0x46);
          if (isPdf) {
            const pdfUrl = URL.createObjectURL(
              blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' })
            );
            if (!cancelled) {
              revokePreviousBlobs();
              blobUrlsRef.current = [pdfUrl];
              setPdfBlobUrl(pdfUrl);
            } else {
              URL.revokeObjectURL(pdfUrl);
            }
            return;
          }
          const parsed = await parseEpubBlob(blob, book.title);
          if (!cancelled) {
            revokePreviousBlobs();
            blobUrlsRef.current = parsed.blobUrls;
            setLoadedChapters(parsed.chapters);
            setIsImageHeavyBook(parsed.isImageHeavy);
            if (parsed.author && parsed.author !== 'Unknown Author') {
              setResolvedAuthor(parsed.author);
            }
          } else {
            parsed.blobUrls.forEach((u) => URL.revokeObjectURL(u));
          }
          return;
        }

        // 2. Built-in Web Novel adapter streaming (supports multi-source seriesChapters & per-chapter offline blobs)
        const hasSeriesChapters = Boolean(book.seriesChapters && book.seriesChapters.length > 0);
        const novelAdapter = book.sourceId ? getBuiltinAdapter(book.sourceId) : undefined;
        if (
          hasSeriesChapters ||
          (novelAdapter && novelAdapter.category === 'novels' && novelAdapter.getChapterHtml)
        ) {
          const requestedUrl = (activeStreamUrl || '').trim();
          const chs: SourceChapter[] = hasSeriesChapters
            ? book.seriesChapters!.map((sc) => ({
                id: sc.id,
                sourceId: sc.sourceId || book.sourceId || 'direct',
                title: sc.title,
                chapterNumber:
                  sc.chapterNumber !== undefined ? String(sc.chapterNumber) : undefined,
                url: sc.chapterUrl || '',
              }))
            : remoteNovelChapters.length > 0
              ? remoteNovelChapters
              : novelAdapter?.getChapters
                ? await fetchAdapterChapters(book).catch(() => [])
                : [];
          if (chs.length > 0) {
            const matchedIdx = requestedUrl
              ? chs.findIndex(
                  (c) =>
                    c.url === requestedUrl ||
                    (c.url && c.url.replace(/\/+$/, '') === requestedUrl.replace(/\/+$/, '')) ||
                    (book.lastReadChapterId && c.id === book.lastReadChapterId)
                )
              : book.lastReadChapterId
                ? chs.findIndex((c) => c.id === book.lastReadChapterId)
                : -1;
            const activeChIdx = matchedIdx >= 0 ? matchedIdx : 0;
            const activeCh = chs[activeChIdx] ?? chs[0];

            // Prefer offline chapter blob from localVault if downloaded
            const offlineChBlob = await getChapterBlob(book.id, activeCh.id);
            let loaded: { title: string; paragraphs: string[]; html?: string } | null = null;
            if (offlineChBlob) {
              try {
                const parsedJson = JSON.parse(await offlineChBlob.text()) as {
                  title?: string;
                  paragraphs?: string[];
                  html?: string;
                };
                loaded = {
                  title: parsedJson.title || activeCh.title,
                  paragraphs: parsedJson.paragraphs ?? [],
                  html: parsedJson.html,
                };
              } catch {
                loaded = null;
              }
            }

            if (!loaded) {
              const chapterAdapterId = activeCh.sourceId || novelAdapter?.id || book.sourceId;
              const chapterAdapter = chapterAdapterId ? getBuiltinAdapter(chapterAdapterId) : undefined;
              if (chapterAdapter?.getChapterHtml && activeCh.url) {
                loaded = await fetchAdapterChapterHtml(chapterAdapter.id, activeCh);
              } else if (activeCh.url) {
                const live = await streamHtmlChapter(activeCh.url);
                loaded = { title: live.title, paragraphs: live.paragraphs };
              }
            }

            if (loaded && !cancelled) {
              setRemoteNovelChapters(chs);
              setActiveRemoteChapterIdx(activeChIdx);
              setActiveChapterIdx(0);
              setLoadedChapters([
                {
                  id: activeCh.id,
                  title: loaded.title,
                  paragraphs: loaded.paragraphs,
                  html: loaded.html,
                },
              ]);
              setLiveHtmlNav(
                activeChIdx > 0 || activeChIdx < chs.length - 1
                  ? {
                      prevUrl: activeChIdx > 0 ? chs[activeChIdx - 1].url : undefined,
                      nextUrl: activeChIdx < chs.length - 1 ? chs[activeChIdx + 1].url : undefined,
                    }
                  : null
              );
              return;
            }
          }

          if (novelAdapter && requestedUrl && /^https?:\/\//i.test(requestedUrl)) {
            const loaded = await fetchAdapterChapterHtml(novelAdapter.id, {
              id: book.id,
              sourceId: novelAdapter.id,
              title: book.title,
              url: requestedUrl,
            });
            if (!cancelled) {
              setLoadedChapters([
                {
                  id: `novel-${Date.now()}`,
                  title: loaded.title,
                  paragraphs: loaded.paragraphs,
                  html: loaded.html,
                },
              ]);
              setLiveHtmlNav(null);
            }
            return;
          }
        }

        // 3. Zero-storage streaming: in-memory EPUB / PDF (ArrayBuffer) OR Live HTML Web Novel Chapter
        let remoteUrl = activeStreamUrl;
        if (!remoteUrl && book.kavitaSeriesId) {
          remoteUrl = await fetchKavitaBookStreamUrl(book.kavitaSeriesId);
        }
        const canStreamBinaryBook =
          Boolean(remoteUrl || book.archiveIdentifier) &&
          (book.format === 'EPUB' ||
            book.format === 'PDF' ||
            (remoteUrl ?? '').toLowerCase().includes('.epub') ||
            (remoteUrl ?? '').toLowerCase().includes('.pdf'));

        if (canStreamBinaryBook) {
          const streamed = await fetchRemoteEpubArrayBuffer({
            ...book,
            streamUrl: remoteUrl,
          });
          if (streamed) {
            const bytes = new Uint8Array(streamed.buffer.slice(0, 4));
            const isPdf =
              (bytes.length >= 4 &&
                bytes[0] === 0x25 &&
                bytes[1] === 0x50 &&
                bytes[2] === 0x44 &&
                bytes[3] === 0x46) ||
              streamed.contentType.toLowerCase().includes('application/pdf');
            if (isPdf) {
              const pdfUrl = URL.createObjectURL(
                new Blob([streamed.buffer], { type: 'application/pdf' })
              );
              if (!cancelled) {
                revokePreviousBlobs();
                blobUrlsRef.current = [pdfUrl];
                setPdfBlobUrl(pdfUrl);
                setLiveHtmlNav(null);
              } else {
                URL.revokeObjectURL(pdfUrl);
              }
              return;
            }
            const isZip = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
            if (isZip) {
              const tempBlob = new Blob([streamed.buffer], { type: 'application/epub+zip' });
              const parsed = await parseEpubBlob(tempBlob, book.title);
              if (!cancelled) {
                revokePreviousBlobs();
                blobUrlsRef.current = parsed.blobUrls;
                setLoadedChapters(parsed.chapters);
                setIsImageHeavyBook(parsed.isImageHeavy);
                setLiveHtmlNav(null);
                if (parsed.author && parsed.author !== 'Unknown Author') {
                  setResolvedAuthor(parsed.author);
                }
              } else {
                parsed.blobUrls.forEach((u) => URL.revokeObjectURL(u));
              }
              return;
            }
            if (remoteUrl && streamed.contentType.toLowerCase().includes('html')) {
              const liveCh = await streamHtmlChapter(remoteUrl);
              if (!cancelled) {
                setLoadedChapters([
                  {
                    id: `live-${Date.now()}`,
                    title: liveCh.title,
                    paragraphs: liveCh.paragraphs,
                  },
                ]);
                setLiveHtmlNav(
                  liveCh.prevUrl || liveCh.nextUrl
                    ? { prevUrl: liveCh.prevUrl, nextUrl: liveCh.nextUrl }
                    : null
                );
              }
              return;
            }
          }
        }

        // 4. Direct Live HTML Chapter streaming for web novels
        if (remoteUrl && /^https?:\/\//i.test(remoteUrl)) {
          const liveCh = await streamHtmlChapter(remoteUrl);
          if (!cancelled) {
            setLoadedChapters([
              {
                id: `live-${Date.now()}`,
                title: liveCh.title,
                paragraphs: liveCh.paragraphs,
              },
            ]);
            setLiveHtmlNav(
              liveCh.prevUrl || liveCh.nextUrl
                ? { prevUrl: liveCh.prevUrl, nextUrl: liveCh.nextUrl }
                : null
            );
          }
          return;
        }

        if (!cancelled) {
          if (book.chapters && book.chapters.length > 0) {
            setLoadedChapters(book.chapters);
          } else {
            setEpubError('No local EPUB file or streamable URL available for this title.');
          }
        }
      } catch (err) {
        if (!cancelled) {
          if (book.chapters && book.chapters.length > 0) {
            setLoadedChapters(book.chapters);
          } else {
            setEpubError(err instanceof Error ? err.message : 'Unable to stream or parse book.');
          }
        }
      } finally {
        if (!cancelled) setLoadingEpub(false);
      }
    })();

    return () => {
      cancelled = true;
      revokePreviousBlobs();
    };
  }, [book.id, book.title, book.author, book.chapters, book.format, book.archiveIdentifier, activeStreamUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  const chapters = useMemo(
    () =>
      loadedChapters.length > 0
        ? loadedChapters
        : [
            {
              id: 'empty-1',
              title: loadingEpub ? 'Opening Book...' : book.title,
              paragraphs: [
                loadingEpub
                  ? 'Unpacking chapters from your library...'
                  : epubError || book.synopsis || 'No readable chapters found.',
              ],
            },
          ],
    [loadedChapters, loadingEpub, epubError, book.title, book.synopsis]
  );

  const isRemoteNovelMode = remoteNovelChapters.length > 0;
  const safeChapterIdx = Math.min(chapters.length - 1, Math.max(0, activeChapterIdx));
  const activeChapter = chapters[safeChapterIdx] ?? chapters[0];
  const logicalChapterIndex = isRemoteNovelMode ? activeRemoteChapterIdx : safeChapterIdx;
  const logicalTotalChapters = isRemoteNovelMode ? remoteNovelChapters.length : chapters.length;

  const hasPrevChapter = isRemoteNovelMode
    ? activeRemoteChapterIdx > 0
    : Boolean(liveHtmlNav?.prevUrl) || safeChapterIdx > 0;
  const hasNextChapter = isRemoteNovelMode
    ? activeRemoteChapterIdx < remoteNovelChapters.length - 1
    : Boolean(liveHtmlNav?.nextUrl) || safeChapterIdx < chapters.length - 1;

  const prevChapterTitle = isRemoteNovelMode
    ? remoteNovelChapters[activeRemoteChapterIdx - 1]?.title
    : safeChapterIdx > 0
      ? chapters[safeChapterIdx - 1]?.title
      : liveHtmlNav?.prevUrl
        ? 'Previous Chapter'
        : undefined;

  const nextChapterTitle = isRemoteNovelMode
    ? remoteNovelChapters[activeRemoteChapterIdx + 1]?.title
    : safeChapterIdx < chapters.length - 1
      ? chapters[safeChapterIdx + 1]?.title
      : liveHtmlNav?.nextUrl
        ? 'Next Chapter'
        : undefined;

  // Unified chapter list for the Contents dropdown
  const contentsChapters = useMemo(() => {
    if (isRemoteNovelMode) {
      return remoteNovelChapters.map((c, idx) => ({
        id: c.id,
        title: c.title || `Chapter ${idx + 1}`,
        index: idx,
        url: c.url,
      }));
    }
    return chapters.map((c, idx) => ({
      id: c.id,
      title: c.title || `Chapter ${idx + 1}`,
      index: idx,
      url: undefined as string | undefined,
    }));
  }, [isRemoteNovelMode, remoteNovelChapters, chapters]);

  const effectiveFontSize = Math.round(fontSize * zoom);

  // Measure viewport dimensions for real multi-column pagination
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({
          width: Math.floor(rect.width),
          height: Math.floor(rect.height),
        });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [layoutMode, pdfBlobUrl]);

  // Measure paginated page count whenever chapter, typography, zoom, or viewport changes
  const measureChapterPages = useCallback(() => {
    if (layoutMode === 'paginated') {
      const contentEl = columnContentRef.current;
      if (!contentEl) return;
      if (activeChapter.isImageHeavy || isImageHeavyBook) {
        setTotalPagesInChapter(1);
        setPageInChapter(0);
        return;
      }
      const count = computeMultiColumnPageCount(
        contentEl.scrollWidth,
        viewportSize.width,
        COLUMN_GAP
      );
      setTotalPagesInChapter(count);

      if (pendingPageTargetRef.current !== null) {
        const target = pendingPageTargetRef.current;
        pendingPageTargetRef.current = null;
        const resolved =
          target === 'last' ? Math.max(0, count - 1) : clampPageInChapter(target, count);
        setPageInChapter(resolved);
      } else {
        setPageInChapter((prev) => clampPageInChapter(prev, count));
      }
    } else {
      const scrollEl = scrollContainerRef.current;
      if (!scrollEl) return;
      const pageCount = Math.max(
        1,
        Math.ceil(scrollEl.scrollHeight / Math.max(1, scrollEl.clientHeight))
      );
      setTotalPagesInChapter(pageCount);
      if (pendingPageTargetRef.current !== null) {
        const target = pendingPageTargetRef.current;
        pendingPageTargetRef.current = null;
        const resolved =
          target === 'last' ? Math.max(0, pageCount - 1) : clampPageInChapter(target, pageCount);
        setPageInChapter(resolved);
        const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
        scrollEl.scrollTo({
          top: pageCount > 1 ? (resolved / (pageCount - 1)) * maxScroll : 0,
          behavior: 'auto',
        });
      } else {
        setPageInChapter((prev) => clampPageInChapter(prev, pageCount));
      }
    }
  }, [layoutMode, activeChapter.isImageHeavy, isImageHeavyBook, viewportSize.width]);

  useLayoutEffect(() => {
    const raf = requestAnimationFrame(() => {
      measureChapterPages();
    });
    return () => cancelAnimationFrame(raf);
  }, [
    measureChapterPages,
    activeChapter.id,
    activeChapter.html,
    activeChapter.paragraphs.length,
    effectiveFontSize,
    lineHeight,
    font,
    margins,
    viewportSize.width,
    viewportSize.height,
  ]);

  const markChapterFinished = useCallback(() => {
    const chId = activeChapter.id || `${book.id}-ch-${logicalChapterIndex + 1}`;
    const overallPct =
      logicalTotalChapters > 1
        ? Math.min(100, Math.round(((logicalChapterIndex + 1) / logicalTotalChapters) * 100))
        : 100;
    onUpdateProgress(book.id, overallPct, {
      chapterId: chId,
      chapterTitle: activeChapter.title,
      chapterUrl: activeStreamUrl,
      progress: 100,
      completed: true,
      currentPage: totalPagesInChapter,
      totalPages: totalPagesInChapter,
      updatedAt: Date.now(),
      chapterIndex: logicalChapterIndex,
      totalChapters: logicalTotalChapters || undefined,
    });
  }, [
    activeChapter.id,
    activeChapter.title,
    book.id,
    logicalChapterIndex,
    logicalTotalChapters,
    activeStreamUrl,
    totalPagesInChapter,
    onUpdateProgress,
  ]);

  const switchToChapter = useCallback(
    (
      nextIdx: number,
      options?: { markCurrentFinished?: boolean; targetPage?: number | 'last'; urlOverride?: string }
    ) => {
      if (options?.markCurrentFinished) {
        markChapterFinished();
      }
      setSelectedParagraph(null);

      if (isRemoteNovelMode) {
        const target = remoteNovelChapters[nextIdx];
        if (!target) return;
        const resolvedTarget =
          options?.targetPage !== undefined
            ? options.targetPage
            : getSavedPageForChapter(target.id, nextIdx);
        pendingPageTargetRef.current = resolvedTarget;
        setPageInChapter(typeof resolvedTarget === 'number' ? resolvedTarget : 0);
        setActiveRemoteChapterIdx(nextIdx);
        setActiveStreamUrl(target.url);
        return;
      }

      if (options?.urlOverride) {
        pendingPageTargetRef.current = options.targetPage ?? 0;
        setPageInChapter(0);
        setActiveStreamUrl(options.urlOverride);
        return;
      }

      const clampedCh = Math.max(0, Math.min(chapters.length - 1, nextIdx));
      const targetCh = chapters[clampedCh];
      const resolvedTarget =
        options?.targetPage !== undefined
          ? options.targetPage
          : getSavedPageForChapter(targetCh?.id, clampedCh);
      pendingPageTargetRef.current = resolvedTarget;
      setActiveChapterIdx(clampedCh);
      setPageInChapter(typeof resolvedTarget === 'number' ? resolvedTarget : 0);
      if (layoutMode === 'scroll' && scrollContainerRef.current) {
        scrollContainerRef.current.scrollTo({ top: 0, behavior: 'auto' });
      }
    },
    [
      markChapterFinished,
      isRemoteNovelMode,
      remoteNovelChapters,
      chapters,
      getSavedPageForChapter,
      layoutMode,
    ]
  );

  // Sync progress (overall + per-chapter) back to parent Library
  useEffect(() => {
    if (loadingEpub || !activeChapter || activeChapter.id === 'empty-1') return;
    const safePage = clampPageInChapter(pageInChapter, totalPagesInChapter);
    const chPct =
      totalPagesInChapter <= 1
        ? 100
        : Math.round(((safePage + 1) / totalPagesInChapter) * 100);
    const overallPct =
      logicalTotalChapters > 1
        ? Math.min(
            100,
            Math.round(
              ((logicalChapterIndex + (safePage + 1) / Math.max(1, totalPagesInChapter)) /
                logicalTotalChapters) *
                100
            )
          )
        : chPct;

    onUpdateProgress(book.id, overallPct, {
      chapterId: activeChapter.id || `${book.id}-ch-${logicalChapterIndex + 1}`,
      chapterTitle: activeChapter.title,
      chapterUrl: activeStreamUrl,
      progress: chPct,
      completed: safePage >= totalPagesInChapter - 1 && (totalPagesInChapter > 1 || chPct >= 95),
      currentPage: safePage + 1,
      totalPages: totalPagesInChapter,
      updatedAt: Date.now(),
      chapterIndex: logicalChapterIndex,
      totalChapters: logicalTotalChapters || undefined,
    });
  }, [
    pageInChapter,
    totalPagesInChapter,
    logicalChapterIndex,
    logicalTotalChapters,
    activeChapter.id,
    loadingEpub,
    book.id,
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  // Horizontal swipe / edge button navigation (with smooth chapter boundary transitions)
  const navigatePagedBy = useCallback(
    (delta: number) => {
      const nav = resolvePagedNavigation({
        currentPageIndex: pageInChapter,
        totalPagesInChapter,
        stepDelta: delta,
        hasPrevChapter,
        hasNextChapter,
      });

      if (nav.action === 'page') {
        setPageInChapter(nav.nextPageIndex);
      } else if (nav.action === 'next-chapter') {
        if (!isRemoteNovelMode && liveHtmlNav?.nextUrl && safeChapterIdx >= chapters.length - 1) {
          switchToChapter(logicalChapterIndex + 1, {
            markCurrentFinished: true,
            targetPage: 0,
            urlOverride: liveHtmlNav.nextUrl,
          });
        } else {
          switchToChapter(logicalChapterIndex + 1, {
            markCurrentFinished: true,
            targetPage: 0,
          });
        }
      } else if (nav.action === 'prev-chapter') {
        if (!isRemoteNovelMode && liveHtmlNav?.prevUrl && safeChapterIdx <= 0) {
          switchToChapter(logicalChapterIndex - 1, {
            targetPage: 'last',
            urlOverride: liveHtmlNav.prevUrl,
          });
        } else {
          switchToChapter(logicalChapterIndex - 1, {
            targetPage: 'last',
          });
        }
      }
    },
    [
      pageInChapter,
      totalPagesInChapter,
      hasPrevChapter,
      hasNextChapter,
      isRemoteNovelMode,
      liveHtmlNav,
      safeChapterIdx,
      chapters.length,
      logicalChapterIndex,
      switchToChapter,
    ]
  );

  // Bottom bar page scrubber & prev/next page arrows (strictly scoped to current chapter — never jumps chapters)
  const jumpToPageInCurrentChapter = useCallback(
    (targetIdx: number) => {
      const clamped = clampPageInChapter(targetIdx, totalPagesInChapter);
      setPageInChapter(clamped);
      if (layoutMode === 'scroll' && scrollContainerRef.current) {
        const el = scrollContainerRef.current;
        const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
        const targetTop =
          totalPagesInChapter > 1 ? (clamped / (totalPagesInChapter - 1)) * maxScroll : 0;
        el.scrollTo({ top: targetTop, behavior: 'smooth' });
      }
    },
    [totalPagesInChapter, layoutMode]
  );

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (drawer === 'search') return;
      if (e.key === 'ArrowRight') {
        if (layoutMode === 'paginated') navigatePagedBy(1);
        else jumpToPageInCurrentChapter(stepPageInChapter(pageInChapter, totalPagesInChapter, 1));
      } else if (e.key === 'ArrowLeft') {
        if (layoutMode === 'paginated') navigatePagedBy(-1);
        else jumpToPageInCurrentChapter(stepPageInChapter(pageInChapter, totalPagesInChapter, -1));
      } else if (e.key === 'Escape') {
        if (drawer) setDrawer(null);
        else if (selectedParagraph) setSelectedParagraph(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    drawer,
    layoutMode,
    navigatePagedBy,
    jumpToPageInCurrentChapter,
    pageInChapter,
    totalPagesInChapter,
    selectedParagraph,
    onClose,
  ]);

  const bookHighlights = useMemo(
    () => highlights.filter((h) => h.bookId === book.id),
    [highlights, book.id]
  );

  const bookBookmarks = useMemo(
    () => bookmarks.filter((b) => b.bookId === book.id),
    [bookmarks, book.id]
  );

  const isCurrentBookmarked = bookBookmarks.some(
    (b) => b.chapterIndex === logicalChapterIndex && b.pageIndex === pageInChapter
  );

  const handleToggleCurrentBookmark = () => {
    onToggleBookmark({
      id: `bm-${book.id}-${logicalChapterIndex}-${pageInChapter}`,
      bookId: book.id,
      chapterIndex: logicalChapterIndex,
      pageIndex: pageInChapter,
      label: `${activeChapter.title} · Page ${pageInChapter + 1}`,
      createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });
  };

  const handleJumpToBookmark = (bm: BookmarkItem) => {
    setDrawer(null);
    if (bm.chapterIndex !== logicalChapterIndex) {
      switchToChapter(bm.chapterIndex, { targetPage: bm.pageIndex });
    } else {
      jumpToPageInCurrentChapter(bm.pageIndex);
    }
  };

  // Global text search results across all loaded chapters
  const searchResults = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (q.length < 2) return [];
    const hits: { chapterIndex: number; chapterTitle: string; snippet: string }[] = [];
    chapters.forEach((ch, chIdx) => {
      ch.paragraphs.forEach((para) => {
        if (para.toLowerCase().includes(q)) {
          hits.push({
            chapterIndex: chIdx,
            chapterTitle: ch.title,
            snippet: para,
          });
        }
      });
    });
    return hits.slice(0, 60);
  }, [chapters, searchTerm]);

  const themeCfg = THEME_STYLES[theme];

  const fontClass =
    font === 'serif'
      ? 'font-reader-serif'
      : font === 'dyslexic'
      ? 'font-reader-dyslexic'
      : font === 'mono'
      ? 'font-mono-tech'
      : '';

  const marginPadClass = isImageHeavyBook || activeChapter?.isImageHeavy
    ? 'px-0 sm:px-4'
    : margins === 'compact'
    ? 'px-4 sm:px-6'
    : margins === 'wide'
    ? 'px-8 sm:px-16'
    : 'px-5 sm:px-10';

  const handleSaveHighlight = () => {
    if (!selectedParagraph) return;
    onAddHighlight({
      id: `hl-${Date.now()}`,
      bookId: book.id,
      chapterIndex: selectedParagraph.chapterIndex,
      paragraphIndex: selectedParagraph.paragraphIndex,
      excerpt: selectedParagraph.text.slice(0, 140),
      note: noteDraft.trim(),
      color: highlightColor,
      createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });
    setSelectedParagraph(null);
    setNoteDraft('');
    setDictWord(null);
  };

  const matchedDictWords = useMemo(() => {
    if (!selectedParagraph) return [];
    const lower = selectedParagraph.text.toLowerCase();
    return Object.keys(OFFLINE_DICTIONARY).filter((w) => lower.includes(w));
  }, [selectedParagraph]);

  const renderParagraph = (chIdx: number, pIdx: number, text: string) => {
    const existingHl = bookHighlights.find(
      (h) => h.chapterIndex === chIdx && h.paragraphIndex === pIdx
    );
    const isSelected =
      selectedParagraph?.chapterIndex === chIdx &&
      selectedParagraph?.paragraphIndex === pIdx;

    return (
      <p
        key={`${chIdx}-${pIdx}`}
        onClick={(e) => {
          e.stopPropagation();
          setSelectedParagraph({ chapterIndex: chIdx, paragraphIndex: pIdx, text });
          setDictWord(null);
        }}
        className={`rounded-xl px-2 py-1 -mx-2 transition-colors cursor-pointer ${
          existingHl
            ? `${HIGHLIGHT_CLASSES[existingHl.color]} border`
            : isSelected
            ? 'bg-cyan-500/15 ring-1 ring-cyan-400/60'
            : 'hover:bg-slate-500/8'
        }`}
        style={{ fontSize: `${effectiveFontSize}px`, lineHeight, breakInside: 'avoid-column' }}
      >
        {text}
        {existingHl?.note && (
          <span className="block mt-1.5 text-xs font-mono-tech opacity-80">
            Note: {existingHl.note}
          </span>
        )}
      </p>
    );
  };

  const renderChapterBody = () => (
    <>
      {!activeChapter.isImageHeavy && (
        <div className="pb-3 mb-4 border-b border-current/15">
          <p className={`text-xs font-mono-tech ${themeCfg.muted}`}>{resolvedAuthor}</p>
          <h2 className="text-xl sm:text-2xl font-bold mt-1">{activeChapter.title}</h2>
        </div>
      )}

      {activeChapter.html ? (
        <div
          className={`nocturne-epub-html ${activeChapter.isImageHeavy ? 'is-image-heavy' : ''}`}
          style={
            activeChapter.isImageHeavy
              ? undefined
              : { fontSize: `${effectiveFontSize}px`, lineHeight }
          }
          onLoadCapture={() => {
            requestAnimationFrame(() => measureChapterPages());
          }}
          dangerouslySetInnerHTML={{ __html: sanitizeReaderHtml(activeChapter.html) }}
        />
      ) : (
        <div className="space-y-4">
          {activeChapter.paragraphs.map((text, pIdx) =>
            renderParagraph(logicalChapterIndex, pIdx, text)
          )}
        </div>
      )}
    </>
  );

  if (pdfBlobUrl) {
    return (
      <div className={`fixed inset-0 z-50 flex flex-col ${themeCfg.bg} ${themeCfg.text}`}>
        <header
          className={`sticky top-0 z-30 pt-safe border-b ${themeCfg.border} ${themeCfg.surface} backdrop-blur-md`}
        >
          <div className="max-w-5xl mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={onClose}
                aria-label="Exit PDF reader"
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center hover:bg-slate-500/15 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <p className="text-sm font-bold truncate">{book.title}</p>
                <p className={`text-[11px] font-mono-tech truncate ${themeCfg.muted}`}>
                  PDF Document · {resolvedAuthor}
                </p>
              </div>
            </div>
            <a
              href={pdfBlobUrl}
              target="_blank"
              rel="noreferrer"
              className="px-2.5 py-1.5 rounded-lg border border-cyan-500/45 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] text-xs font-semibold shrink-0"
            >
              Open Full PDF
            </a>
          </div>
        </header>
        <main className="flex-1 overflow-hidden bg-slate-900">
          <iframe src={pdfBlobUrl} title={book.title} className="w-full h-full border-0 bg-white" />
        </main>
      </div>
    );
  }

  const stride = viewportSize.width + COLUMN_GAP;
  const pageTranslateX = -(pageInChapter * stride) + dragOffsetX;
  const remainingPagesInChapter = Math.max(0, totalPagesInChapter - (pageInChapter + 1));

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col ${themeCfg.bg} ${themeCfg.text} transition-colors duration-200`}
    >
      {/* Top Pop-Over Navigation Bar */}
      <header
        className={`sticky top-0 z-30 pt-safe border-b ${themeCfg.border} ${themeCfg.surface} backdrop-blur-md transition-all duration-200 ${
          hudVisible
            ? 'translate-y-0 opacity-100'
            : '-translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        <div className="max-w-5xl mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Exit reader"
              className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center hover:bg-slate-500/15 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <p className="text-sm font-bold truncate">{book.title}</p>
              <p className={`text-[11px] font-mono-tech truncate ${themeCfg.muted}`}>
                {activeChapter.title}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {/* Contents Dropdown Button */}
            <button
              type="button"
              onClick={() => setDrawer(drawer === 'contents' ? null : 'contents')}
              aria-label="Contents"
              aria-expanded={drawer === 'contents'}
              className={`min-h-[38px] px-2.5 rounded-xl flex items-center gap-1.5 text-xs font-semibold cursor-pointer ${
                drawer === 'contents'
                  ? 'bg-cyan-500/20 text-[#00F2FE]'
                  : 'hover:bg-slate-500/15'
              }`}
            >
              <List className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Contents</span>
            </button>

            {/* Bookmarks Dropdown Button */}
            <button
              type="button"
              onClick={() => setDrawer(drawer === 'bookmarks' ? null : 'bookmarks')}
              aria-label="Bookmarks"
              aria-expanded={drawer === 'bookmarks'}
              className={`min-h-[38px] px-2.5 rounded-xl flex items-center gap-1.5 text-xs font-semibold cursor-pointer ${
                drawer === 'bookmarks'
                  ? 'bg-cyan-500/20 text-[#00F2FE]'
                  : isCurrentBookmarked
                    ? 'text-[#00F2FE] hover:bg-slate-500/15'
                    : 'hover:bg-slate-500/15'
              }`}
            >
              <Bookmark className={`w-4 h-4 shrink-0 ${isCurrentBookmarked ? 'fill-[#00F2FE]' : ''}`} />
              <span className="hidden sm:inline">Bookmarks</span>
            </button>

            <button
              type="button"
              onClick={() => setDrawer(drawer === 'annotations' ? null : 'annotations')}
              aria-label="Highlights and notes"
              className={`min-w-[38px] min-h-[38px] rounded-xl flex items-center justify-center cursor-pointer ${
                drawer === 'annotations'
                  ? 'bg-violet-500/20 text-[#C084FC]'
                  : 'hover:bg-slate-500/15'
              }`}
            >
              <Highlighter className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setDrawer(drawer === 'search' ? null : 'search')}
              aria-label="Search book text"
              className={`min-w-[38px] min-h-[38px] rounded-xl flex items-center justify-center cursor-pointer ${
                drawer === 'search' ? 'bg-cyan-500/20 text-[#00F2FE]' : 'hover:bg-slate-500/15'
              }`}
            >
              <Search className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setDrawer(drawer === 'settings' ? null : 'settings')}
              aria-label="Reader settings"
              aria-expanded={drawer === 'settings'}
              className={`min-w-[38px] min-h-[38px] rounded-xl flex items-center justify-center cursor-pointer ${
                drawer === 'settings'
                  ? 'bg-cyan-500/20 text-[#00F2FE]'
                  : 'hover:bg-slate-500/15'
              }`}
            >
              <Settings2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Reading Viewport — Strictly Single Chapter */}
      {layoutMode === 'paginated' ? (
        <main
          className="flex-1 overflow-hidden relative flex flex-col select-none"
          onClick={() => {
            setSelectedParagraph(null);
            if (drawer) setDrawer(null);
            else setHudVisible((v) => !v);
          }}
          onTouchStart={(e) => {
            touchStartX.current = e.touches[0].clientX;
            touchStartY.current = e.touches[0].clientY;
            setIsDraggingSwipe(true);
            setDragOffsetX(0);
          }}
          onTouchMove={(e) => {
            if (touchStartX.current === null || touchStartY.current === null) return;
            const dx = e.touches[0].clientX - touchStartX.current;
            const dy = e.touches[0].clientY - touchStartY.current;
            if (Math.abs(dx) > Math.abs(dy)) {
              setDragOffsetX(dx * 0.45);
            }
          }}
          onTouchEnd={(e) => {
            setIsDraggingSwipe(false);
            setDragOffsetX(0);
            if (touchStartX.current === null) return;
            const dx = e.changedTouches[0].clientX - touchStartX.current;
            touchStartX.current = null;
            touchStartY.current = null;
            // Standard English LTR: swipe left -> next page/chapter, swipe right -> prev page/chapter
            if (dx < -45) navigatePagedBy(1);
            else if (dx > 45) navigatePagedBy(-1);
          }}
        >
          <div className={`flex-1 w-full max-w-3xl mx-auto py-4 sm:py-6 flex flex-col overflow-hidden ${marginPadClass}`}>
            <div ref={viewportRef} className="flex-1 w-full overflow-hidden relative">
              <div
                ref={columnContentRef}
                className={`${fontClass} ${isDraggingSwipe ? '' : 'transition-transform duration-200 ease-out'}`}
                style={
                  activeChapter.isImageHeavy || isImageHeavyBook
                    ? {
                        width: '100%',
                        height: `${viewportSize.height}px`,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }
                    : {
                        height: `${viewportSize.height}px`,
                        columnWidth: `${viewportSize.width}px`,
                        columnGap: `${COLUMN_GAP}px`,
                        columnFill: 'auto',
                        width: `${viewportSize.width}px`,
                        transform: `translate3d(${pageTranslateX}px, 0, 0)`,
                      }
                }
              >
                {renderChapterBody()}
              </div>
            </div>
          </div>

          {/* Left / Right Paging Edge Buttons (LTR Paginated Mode with Chapter Boundary Support) */}
          <button
            type="button"
            disabled={pageInChapter === 0 && !hasPrevChapter}
            onClick={(e) => {
              e.stopPropagation();
              navigatePagedBy(-1);
            }}
            aria-label={pageInChapter === 0 && hasPrevChapter ? 'Previous chapter' : 'Previous page'}
            className="fixed left-2 sm:left-4 top-1/2 -translate-y-1/2 z-20 min-w-[42px] min-h-[42px] rounded-full bg-black/25 backdrop-blur-md border border-white/15 flex items-center justify-center text-current disabled:opacity-20 cursor-pointer hover:bg-black/40"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            disabled={pageInChapter >= totalPagesInChapter - 1 && !hasNextChapter}
            onClick={(e) => {
              e.stopPropagation();
              navigatePagedBy(1);
            }}
            aria-label={
              pageInChapter >= totalPagesInChapter - 1 && hasNextChapter
                ? 'Next chapter'
                : 'Next page'
            }
            className="fixed right-2 sm:right-4 top-1/2 -translate-y-1/2 z-20 min-w-[42px] min-h-[42px] rounded-full bg-black/25 backdrop-blur-md border border-white/15 flex items-center justify-center text-current disabled:opacity-20 cursor-pointer hover:bg-black/40"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </main>
      ) : (
        /* Vertical Scroll Mode — Current Chapter Only + End-of-Chapter Prev/Next Buttons */
        <main
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto relative"
          onClick={() => {
            setSelectedParagraph(null);
            if (drawer) setDrawer(null);
            else setHudVisible((v) => !v);
          }}
          onScroll={(e) => {
            const el = e.currentTarget;
            const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
            const ratio = el.scrollTop / maxScroll;
            const nextPage = clampPageInChapter(
              Math.round(ratio * (totalPagesInChapter - 1)),
              totalPagesInChapter
            );
            setPageInChapter(nextPage);
          }}
        >
          <div className={`max-w-2xl mx-auto py-8 sm:py-12 pb-16 ${marginPadClass} ${fontClass}`}>
            {renderChapterBody()}

            {/* End-of-Chapter Navigation */}
            {(hasPrevChapter || hasNextChapter) && (
              <div
                className="mt-10 pt-6 border-t border-current/15 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5"
                onClick={(e) => e.stopPropagation()}
              >
                {hasPrevChapter && (
                  <button
                    type="button"
                    disabled={loadingEpub}
                    onClick={() => {
                      if (!isRemoteNovelMode && liveHtmlNav?.prevUrl && safeChapterIdx <= 0) {
                        switchToChapter(logicalChapterIndex - 1, {
                          targetPage: 0,
                          urlOverride: liveHtmlNav.prevUrl,
                        });
                      } else {
                        switchToChapter(logicalChapterIndex - 1, { targetPage: 0 });
                      }
                    }}
                    className="flex-1 min-h-[42px] px-4 rounded-xl border border-current/25 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-35 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4 shrink-0" />
                    <span className="truncate">{prevChapterTitle || 'Previous Chapter'}</span>
                  </button>
                )}
                {hasNextChapter && (
                  <button
                    type="button"
                    disabled={loadingEpub}
                    onClick={() => {
                      if (!isRemoteNovelMode && liveHtmlNav?.nextUrl && safeChapterIdx >= chapters.length - 1) {
                        switchToChapter(logicalChapterIndex + 1, {
                          markCurrentFinished: true,
                          targetPage: 0,
                          urlOverride: liveHtmlNav.nextUrl,
                        });
                      } else {
                        switchToChapter(logicalChapterIndex + 1, {
                          markCurrentFinished: true,
                          targetPage: 0,
                        });
                      }
                    }}
                    className="flex-1 min-h-[42px] px-4 rounded-xl grad-cyan text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-35 cursor-pointer"
                  >
                    <span className="truncate">{nextChapterTitle || 'Next Chapter'}</span>
                    <ChevronRight className="w-4 h-4 shrink-0" />
                  </button>
                )}
              </div>
            )}
          </div>
        </main>
      )}

      {/* Interactive Highlight / Note / Dictionary Action Sheet */}
      {selectedParagraph && (
        <div
          className="fixed reader-popover-bottom left-1/2 -translate-x-1/2 z-40 w-[calc(100%-24px)] max-w-lg rounded-2xl glass-panel-elevated p-4 border border-cyan-500/55 shadow-2xl text-slate-900 dark:text-white space-y-3"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono-tech font-semibold text-cyan-600 dark:text-[#00F2FE] flex items-center gap-1.5">
              <Highlighter className="w-3.5 h-3.5" />
              Highlight, Note &amp; Dictionary
            </span>
            <button
              type="button"
              onClick={() => setSelectedParagraph(null)}
              className="min-w-[32px] min-h-[32px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            {(
              [
                { id: 'cyan', swatch: 'bg-[#00F2FE]' },
                { id: 'violet', swatch: 'bg-[#A855F7]' },
                { id: 'amber', swatch: 'bg-amber-400' },
                { id: 'emerald', swatch: 'bg-[#00E676]' },
              ] as const
            ).map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setHighlightColor(c.id)}
                aria-label={`Highlight ${c.id}`}
                className={`w-8 h-8 rounded-full ${c.swatch} cursor-pointer transition-transform ${
                  highlightColor === c.id ? 'ring-2 ring-white scale-110' : 'opacity-70'
                }`}
              />
            ))}

            <input
              type="text"
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Add marginal note (optional)..."
              className="flex-1 min-h-[38px] px-3 rounded-xl bg-white/80 dark:bg-[#0B0F20] border border-slate-300 dark:border-[#2D3359] text-xs focus:outline-none focus:border-[#00F2FE]"
            />

            <button
              type="button"
              onClick={handleSaveHighlight}
              className="min-h-[38px] px-3.5 rounded-xl grad-cyan text-slate-950 text-xs font-bold shrink-0 cursor-pointer"
            >
              Save
            </button>
          </div>

          {matchedDictWords.length > 0 && (
            <div className="pt-2 border-t border-slate-200 dark:border-[#22263F] space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                  Dictionary:
                </span>
                {matchedDictWords.map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setDictWord(dictWord === w ? null : w)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono-tech border cursor-pointer ${
                      dictWord === w
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-600 dark:text-[#00F2FE]'
                        : 'border-slate-300 dark:border-[#2D3359]'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>

              {dictWord && OFFLINE_DICTIONARY[dictWord] && (
                <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-[#0D1122] text-xs space-y-0.5">
                  <p className="font-bold capitalize">
                    {dictWord}{' '}
                    <span className="font-mono-tech font-normal text-cyan-600 dark:text-[#00F2FE]">
                      {OFFLINE_DICTIONARY[dictWord].phonetic} · {OFFLINE_DICTIONARY[dictWord].part}
                    </span>
                  </p>
                  <p className="text-slate-600 dark:text-slate-300">
                    {OFFLINE_DICTIONARY[dictWord].definition}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Drawers (Contents / Bookmarks / Highlights / Search / Settings) */}
      {drawer && (
        <div
          className="fixed inset-x-0 reader-drawer-top z-40 max-h-[68dvh] overflow-y-auto border-b border-cyan-500/40 glass-panel-elevated text-slate-900 dark:text-white shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="max-w-2xl mx-auto p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE]" />
                <span>
                  {drawer === 'contents'
                    ? `Contents (${contentsChapters.length})`
                    : drawer === 'bookmarks'
                    ? `Bookmarks (${bookBookmarks.length})`
                    : drawer === 'annotations'
                    ? `Highlights & Notes (${bookHighlights.length})`
                    : drawer === 'search'
                    ? 'Global Text Search'
                    : 'Reader Settings'}
                </span>
              </h3>
              <div className="flex items-center gap-2">
                {drawer === 'bookmarks' && (
                  <button
                    type="button"
                    onClick={handleToggleCurrentBookmark}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                      isCurrentBookmarked
                        ? 'bg-amber-500/20 border border-amber-500/50 text-amber-600 dark:text-amber-300'
                        : 'grad-cyan text-slate-950'
                    }`}
                  >
                    <Bookmark className={`w-3.5 h-3.5 ${isCurrentBookmarked ? 'fill-current' : ''}`} />
                    <span>{isCurrentBookmarked ? 'Remove Current' : 'Bookmark Page'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDrawer(null)}
                  aria-label="Close drawer"
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Contents (Chapters / TOC) Dropdown */}
            {drawer === 'contents' && (
              <div className="divide-y divide-slate-200/70 dark:divide-[#1E2440] rounded-xl border border-slate-200 dark:border-[#22263F] overflow-hidden">
                {contentsChapters.map((ch) => {
                  const isActive = ch.index === logicalChapterIndex;
                  const entry =
                    book.chapterProgress?.[ch.id] ||
                    book.chapterProgress?.[`${book.id}-ch-${ch.index + 1}`];
                  const statusInfo = getChapterReadStatus(entry);
                  const isFinished = statusInfo.status === 'finished';
                  const isInProgress = statusInfo.status === 'in-progress';
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => {
                        setDrawer(null);
                        if (ch.index !== logicalChapterIndex) {
                          switchToChapter(ch.index);
                        }
                      }}
                      className={`w-full min-h-[44px] px-3.5 py-2.5 text-left flex items-center justify-between gap-2 text-xs sm:text-sm cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-cyan-500/18 text-cyan-700 dark:text-[#00F2FE] font-bold'
                          : 'hover:bg-slate-500/10'
                      } ${isFinished && !isActive ? 'opacity-75' : ''}`}
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        {isFinished ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 dark:text-[#00E676] shrink-0" />
                        ) : isInProgress ? (
                          <Clock className="w-3.5 h-3.5 text-cyan-500 dark:text-[#00F2FE] shrink-0" />
                        ) : (
                          <span className="w-2 h-2 rounded-full bg-slate-400 dark:bg-slate-600 mx-[3px] shrink-0" />
                        )}
                        <span className="truncate">{ch.title}</span>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 rounded font-mono-tech text-[10px] shrink-0 ${
                          isActive
                            ? 'bg-cyan-500/20 text-cyan-700 dark:text-[#00F2FE]'
                            : isFinished
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-[#00E676]'
                              : isInProgress
                                ? 'bg-cyan-500/12 text-cyan-700 dark:text-[#00F2FE]'
                                : 'bg-slate-200/70 dark:bg-[#192040] text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {isActive ? 'Reading' : statusInfo.badgeLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Bookmarks Dropdown */}
            {drawer === 'bookmarks' && (
              <div className="space-y-2">
                {bookBookmarks.length === 0 ? (
                  <p className="text-xs text-slate-400 py-2">
                    No bookmarks saved yet. Tap &ldquo;Bookmark Page&rdquo; to save {activeChapter.title} · Page {pageInChapter + 1}.
                  </p>
                ) : (
                  bookBookmarks.map((bm) => (
                    <div
                      key={bm.id}
                      className="p-2.5 rounded-xl bg-white/50 dark:bg-[#0D1122] border border-slate-200 dark:border-[#22263F] flex items-center justify-between gap-2 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => handleJumpToBookmark(bm)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <p className="font-semibold truncate">{bm.label}</p>
                        <p className="text-[10px] font-mono-tech text-slate-500 dark:text-slate-400">
                          Ch. {bm.chapterIndex + 1} · Page {bm.pageIndex + 1} · {bm.createdAt}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleBookmark(bm)}
                        aria-label="Remove bookmark"
                        className="min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center text-rose-500 hover:bg-rose-500/15 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Highlights & Notes */}
            {drawer === 'annotations' && (
              <div className="space-y-2">
                {bookHighlights.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Tap any paragraph while reading to highlight or attach a note.
                  </p>
                ) : (
                  bookHighlights.map((hl) => (
                    <div
                      key={hl.id}
                      className="p-3 rounded-xl bg-white/50 dark:bg-[#0D1122] border border-slate-200 dark:border-[#22263F] space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs italic line-clamp-2">&ldquo;{hl.excerpt}...&rdquo;</p>
                        <button
                          type="button"
                          onClick={() => onRemoveHighlight(hl.id)}
                          aria-label="Remove highlight"
                          className="text-rose-500 hover:text-rose-400 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {hl.note && (
                        <p className="text-xs text-cyan-600 dark:text-[#00F2FE] flex items-center gap-1">
                          <StickyNote className="w-3 h-3" />
                          <span>{hl.note}</span>
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Search */}
            {drawer === 'search' && (
              <div className="space-y-3">
                <input
                  type="text"
                  autoFocus
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search words across chapters..."
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-sm focus:outline-none focus:border-[#00F2FE]"
                />
                <div className="max-h-56 overflow-y-auto space-y-2">
                  {searchTerm.trim().length < 2 ? (
                    <p className="text-xs text-slate-400">
                      Type at least 2 characters to search the book.
                    </p>
                  ) : searchResults.length === 0 ? (
                    <p className="text-xs text-slate-400">No matches found.</p>
                  ) : (
                    searchResults.map((hit, i) => (
                      <button
                        key={`${hit.chapterIndex}-${i}`}
                        type="button"
                        onClick={() => {
                          setDrawer(null);
                          switchToChapter(hit.chapterIndex, { targetPage: 0 });
                        }}
                        className="w-full p-3 rounded-xl text-left bg-white/60 dark:bg-[#0D1122] border border-slate-200 dark:border-[#22263F] hover:border-[#00F2FE] cursor-pointer space-y-1"
                      >
                        <p className="text-[11px] font-mono-tech text-cyan-600 dark:text-[#00F2FE]">
                          {hit.chapterTitle}
                        </p>
                        <p className="text-xs line-clamp-2">{hit.snippet}</p>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Settings (Theme, Font, Zoom, Size/Line Height, Margins, Reading Flow) */}
            {drawer === 'settings' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Backdrop Theme
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(Object.keys(THEME_STYLES) as ReaderTheme[]).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setTheme(t)}
                        className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold border cursor-pointer ${
                          theme === t
                            ? 'border-[#00F2FE] bg-cyan-500/15 text-cyan-600 dark:text-[#00F2FE]'
                            : 'border-slate-300 dark:border-[#2D3359]'
                        }`}
                      >
                        {THEME_STYLES[t].label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Zoom Controls (Nested inside Settings) */}
                <div className="space-y-2">
                  <div className="flex justify-between text-xs font-mono-tech">
                    <span className="font-sans font-semibold text-slate-500 dark:text-slate-400">
                      Zoom
                    </span>
                    <span className="text-cyan-600 dark:text-[#00F2FE]">{Math.round(zoom * 100)}%</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(0.75, +(z - 0.15).toFixed(2)))}
                      aria-label="Zoom out"
                      className="min-h-[38px] rounded-xl text-xs font-semibold border border-slate-300 dark:border-[#2D3359] hover:border-[#00F2FE] flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                      <span>Zoom Out</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom(1)}
                      aria-label="Reset zoom"
                      className={`min-h-[38px] rounded-xl text-xs font-semibold border cursor-pointer ${
                        zoom === 1
                          ? 'border-[#00F2FE] bg-cyan-500/15 text-cyan-600 dark:text-[#00F2FE]'
                          : 'border-slate-300 dark:border-[#2D3359]'
                      }`}
                    >
                      Reset (100%)
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(1.8, +(z + 0.15).toFixed(2)))}
                      aria-label="Zoom in"
                      className="min-h-[38px] rounded-xl text-xs font-semibold border border-slate-300 dark:border-[#2D3359] hover:border-[#00F2FE] flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                      <span>Zoom In</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Typeface
                  </p>
                  <div className="grid grid-cols-4 gap-2">
                    {(
                      [
                        { id: 'serif', label: 'Serif' },
                        { id: 'sans', label: 'Sans' },
                        { id: 'dyslexic', label: 'Dyslexic' },
                        { id: 'mono', label: 'Mono' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setFont(f.id)}
                        className={`min-h-[38px] rounded-xl text-xs font-semibold border cursor-pointer ${
                          font === f.id
                            ? 'border-[#00F2FE] bg-cyan-500/15 text-cyan-600 dark:text-[#00F2FE]'
                            : 'border-slate-300 dark:border-[#2D3359]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs font-mono-tech">
                      <span>Font Size</span>
                      <span className="text-[#00F2FE]">{fontSize}px</span>
                    </div>
                    <input
                      type="range"
                      min={14}
                      max={26}
                      value={fontSize}
                      onChange={(e) => setFontSize(Number(e.target.value))}
                      className="w-full nocturne-range"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs font-mono-tech">
                      <span>Line Height</span>
                      <span className="text-[#00F2FE]">{lineHeight.toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      min={1.3}
                      max={2.1}
                      step={0.1}
                      value={lineHeight}
                      onChange={(e) => setLineHeight(Number(e.target.value))}
                      className="w-full nocturne-range"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Margins
                    </p>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['compact', 'balanced', 'wide'] as MarginSize[]).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setMargins(m)}
                          className={`min-h-[36px] rounded-lg text-xs font-semibold capitalize border cursor-pointer ${
                            margins === m
                              ? 'border-[#00F2FE] bg-cyan-500/15 text-[#00F2FE]'
                              : 'border-slate-300 dark:border-[#2D3359]'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Reading Mode
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          { id: 'paginated', label: 'LTR Pages' },
                          { id: 'scroll', label: 'Vertical Scroll' },
                        ] as const
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => setLayoutMode(mode.id)}
                          className={`min-h-[36px] rounded-lg text-xs font-semibold border cursor-pointer ${
                            layoutMode === mode.id
                              ? 'border-violet-400 bg-violet-500/20 text-violet-300'
                              : 'border-slate-300 dark:border-[#2D3359]'
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bottom Bar: Strictly Page-in-Chapter Counter, Page Scrubber & Page Arrows */}
      <footer
        className={`sticky bottom-0 z-30 pb-safe border-t ${themeCfg.border} ${themeCfg.surface} backdrop-blur-md px-3 sm:px-4 pt-2 transition-all duration-200 ${
          hudVisible
            ? 'translate-y-0 opacity-100'
            : 'translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        <div className="max-w-3xl mx-auto pb-2.5 space-y-1.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pageInChapter <= 0}
              onClick={() =>
                jumpToPageInCurrentChapter(
                  stepPageInChapter(pageInChapter, totalPagesInChapter, -1)
                )
              }
              aria-label="Previous page in chapter"
              title="Previous page"
              className="min-w-[34px] min-h-[34px] rounded-lg border border-current/20 hover:border-[#00F2FE] disabled:opacity-30 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <input
              type="range"
              min={0}
              max={Math.max(0, totalPagesInChapter - 1)}
              value={clampPageInChapter(pageInChapter, totalPagesInChapter)}
              onChange={(e) => jumpToPageInCurrentChapter(Number(e.target.value))}
              aria-label="Chapter page scrubber"
              className="flex-1 nocturne-range"
            />

            <button
              type="button"
              disabled={pageInChapter >= totalPagesInChapter - 1}
              onClick={() =>
                jumpToPageInCurrentChapter(
                  stepPageInChapter(pageInChapter, totalPagesInChapter, 1)
                )
              }
              aria-label="Next page in chapter"
              title="Next page"
              className="min-w-[34px] min-h-[34px] rounded-lg border border-current/20 hover:border-[#00F2FE] disabled:opacity-30 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono-tech">
            <span className="font-semibold text-cyan-600 dark:text-[#00F2FE]">
              {formatChapterPageCounter(pageInChapter, totalPagesInChapter)}
            </span>
            <span className={`${themeCfg.muted} truncate max-w-[60%] text-right`}>
              {remainingPagesInChapter === 0
                ? 'Last page of chapter'
                : `${remainingPagesInChapter} ${remainingPagesInChapter === 1 ? 'page' : 'pages'} left in chapter`}
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
};
