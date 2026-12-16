import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  List,
  Search,
  Settings2,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { BookmarkItem, ChapterProgressEntry, HighlightItem, LibraryBook } from '../types/nocturne';
import { OFFLINE_DICTIONARY } from '../data/mockData';
import { getVaultBlob } from '../services/localVault';
import { parseEpubBlob } from '../services/archiveParser';
import {
  fetchAdapterChapterHtml,
  fetchAdapterChapters,
  fetchRemoteEpubArrayBuffer,
  streamHtmlChapter,
} from '../services/api';
import { getBuiltinAdapter } from '../services/sources/registry';
import { sanitizeReaderHtml } from '../lib/sanitizeHtml';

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
}

type ReaderFont = 'serif' | 'sans' | 'dyslexic' | 'mono';
type ReaderTheme = 'obsidian' | 'oled-amber' | 'sepia' | 'paper';
type MarginSize = 'compact' | 'balanced' | 'wide';
type LayoutMode = 'paginated' | 'scroll';
type DrawerMode = null | 'toc' | 'bookmarks' | 'annotations' | 'search' | 'typography';

interface FlatPage {
  pageIndex: number;
  chapterIndex: number;
  chapterTitle: string;
  paragraphs: { paragraphIndex: number; text: string }[];
  html?: string;
  isImageHeavy?: boolean;
  isChapterStart: boolean;
}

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
}) => {
  const [loadedChapters, setLoadedChapters] = useState(book.chapters ?? []);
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

  useEffect(() => {
    setActiveStreamUrl(book.streamUrl || book.sourceUrl);
    setLiveHtmlNav(null);
  }, [book.id, book.streamUrl, book.sourceUrl]);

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
        // 1. Prefer locally downloaded vault file if present
        const blob = await getVaultBlob(book.id);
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

        // 2. Built-in Web Novel adapter streaming (ReadNovelFull, Tapas Novels, Syosetu)
        const novelAdapter = book.sourceId ? getBuiltinAdapter(book.sourceId) : undefined;
        if (
          novelAdapter &&
          novelAdapter.category === 'novels' &&
          novelAdapter.getChapterHtml
        ) {
          const requestedUrl = (activeStreamUrl || '').trim();
          const chs = novelAdapter.getChapters
            ? await fetchAdapterChapters(book).catch(() => [])
            : [];
          if (chs.length > 0) {
            const matchedIdx = requestedUrl
              ? chs.findIndex(
                  (c) =>
                    c.url === requestedUrl ||
                    c.url.replace(/\/+$/, '') === requestedUrl.replace(/\/+$/, '')
                )
              : -1;
            const activeChIdx = matchedIdx >= 0 ? matchedIdx : 0;
            const activeCh = chs[activeChIdx] ?? chs[0];
            const loaded = await fetchAdapterChapterHtml(novelAdapter.id, activeCh);
            if (!cancelled) {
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
            }
            return;
          }

          // Fallback when opened directly from a chapter URL without a parent series list
          if (requestedUrl && /^https?:\/\//i.test(requestedUrl)) {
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
        const remoteUrl = activeStreamUrl;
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
            // If the URL returned an HTML chapter instead of a ZIP/EPUB, stream it as Live HTML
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

        // 3. Direct Live HTML Chapter streaming for web novels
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
  }, [book.id, book.title, book.author, book.chapters, book.format, book.archiveIdentifier, activeStreamUrl]);

  const chapters = useMemo(
    () =>
      loadedChapters.length > 0
        ? loadedChapters
        : [
            {
              id: 'empty-1',
              title: loadingEpub ? 'Opening EPUB...' : book.title,
              paragraphs: [
                loadingEpub
                  ? 'Unpacking EPUB chapters from your local vault...'
                  : epubError || book.synopsis || 'No readable chapters found.',
              ],
            },
          ],
    [loadedChapters, loadingEpub, epubError, book.title, book.synopsis]
  );

  // Typography & Layout controls
  const [font, setFont] = useState<ReaderFont>('serif');
  const [fontSize, setFontSize] = useState(18);
  const [lineHeight, setLineHeight] = useState(1.7);
  const [margins, setMargins] = useState<MarginSize>('balanced');
  const [theme, setTheme] = useState<ReaderTheme>('obsidian');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('paginated');
  const [hudVisible, setHudVisible] = useState(true);
  const [drawer, setDrawer] = useState<DrawerMode>(null);

  // Search state
  const [searchTerm, setSearchTerm] = useState('');

  // Interactive paragraph highlight / note / dictionary popover
  const [selectedParagraph, setSelectedParagraph] = useState<{
    chapterIndex: number;
    paragraphIndex: number;
    text: string;
  } | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [highlightColor, setHighlightColor] = useState<HighlightItem['color']>('cyan');
  const [dictWord, setDictWord] = useState<string | null>(null);

  // Build paginated pages: render rich XHTML chapters directly when html is available
  // (including full-width manga/illustrated EPUB pages), or paragraph-paginate plain text.
  const pages = useMemo<FlatPage[]>(() => {
    const out: FlatPage[] = [];
    const parasPerPage = fontSize >= 22 ? 2 : 3;
    chapters.forEach((ch, chIdx) => {
      if (ch.html) {
        out.push({
          pageIndex: out.length,
          chapterIndex: chIdx,
          chapterTitle: ch.title,
          isChapterStart: true,
          html: ch.html,
          isImageHeavy: ch.isImageHeavy,
          paragraphs: ch.paragraphs.map((text, offset) => ({ paragraphIndex: offset, text })),
        });
      } else {
        for (let i = 0; i < ch.paragraphs.length; i += parasPerPage) {
          out.push({
            pageIndex: out.length,
            chapterIndex: chIdx,
            chapterTitle: ch.title,
            isChapterStart: i === 0,
            paragraphs: ch.paragraphs
              .slice(i, i + parasPerPage)
              .map((text, offset) => ({ paragraphIndex: i + offset, text })),
          });
        }
      }
    });
    return out;
  }, [chapters, fontSize]);

  const initialPage = useMemo(() => {
    if (book.progress <= 0 || pages.length <= 1) return 0;
    return Math.min(pages.length - 1, Math.round((book.progress / 100) * (pages.length - 1)));
  }, [book.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [currentPageIdx, setCurrentPageIdx] = useState(initialPage);
  const touchStartX = useRef<number | null>(null);

  const safePageIdx = Math.min(pages.length - 1, Math.max(0, currentPageIdx));
  const activePage = pages[safePageIdx] ?? pages[0];

  // Chapter tick positions along bottom scrubber
  const chapterTicks = useMemo(() => {
    const ticks: { chapterIndex: number; title: string; pageIndex: number; pct: number }[] = [];
    pages.forEach((p) => {
      if (p.isChapterStart) {
        ticks.push({
          chapterIndex: p.chapterIndex,
          title: p.chapterTitle,
          pageIndex: p.pageIndex,
          pct: pages.length > 1 ? (p.pageIndex / (pages.length - 1)) * 100 : 0,
        });
      }
    });
    return ticks;
  }, [pages]);

  // Jump to requested chapter when opened at a specific chapter from Library
  const didJumpToInitialChapterRef = useRef(false);
  useEffect(() => {
    didJumpToInitialChapterRef.current = false;
  }, [book.id, book.currentChapter]);

  useEffect(() => {
    if (didJumpToInitialChapterRef.current || pages.length === 0 || loadedChapters.length <= 1) return;
    const targetChIdx = Math.max(0, (book.currentChapter ?? 1) - 1);
    const startPage = pages.find((p) => p.chapterIndex === targetChIdx && p.isChapterStart);
    if (startPage && startPage.pageIndex > 0) {
      setCurrentPageIdx(startPage.pageIndex);
    }
    didJumpToInitialChapterRef.current = true;
  }, [pages, loadedChapters.length, book.currentChapter]);

  // Sync progress (overall + per-chapter) to parent library
  useEffect(() => {
    if (pages.length === 0 || !activePage) return;
    const pct =
      pages.length <= 1 ? 100 : Math.round(((safePageIdx + 1) / pages.length) * 100);
    const chPages = pages.filter((p) => p.chapterIndex === activePage.chapterIndex);
    const posInCh = Math.max(0, chPages.findIndex((p) => p.pageIndex === activePage.pageIndex));
    const chPct =
      chPages.length <= 1 ? 100 : Math.round(((posInCh + 1) / chPages.length) * 100);
    const chObj = loadedChapters[activePage.chapterIndex];
    onUpdateProgress(book.id, pct, {
      chapterId: chObj?.id || `${book.id}-ch-${activePage.chapterIndex + 1}`,
      chapterTitle: activePage.chapterTitle,
      chapterUrl: activeStreamUrl,
      progress: chPct,
      completed: posInCh >= chPages.length - 1 || chPct >= 95,
      currentPage: posInCh + 1,
      totalPages: chPages.length,
      updatedAt: Date.now(),
      chapterIndex: activePage.chapterIndex,
      totalChapters: loadedChapters.length || undefined,
    });
  }, [safePageIdx, pages.length, book.id, activePage?.chapterIndex]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (drawer === 'search') return;
      if (e.key === 'ArrowRight') {
        setCurrentPageIdx((p) => Math.min(pages.length - 1, p + 1));
      } else if (e.key === 'ArrowLeft') {
        setCurrentPageIdx((p) => Math.max(0, p - 1));
      } else if (e.key === 'Escape') {
        if (drawer) setDrawer(null);
        else if (selectedParagraph) setSelectedParagraph(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pages.length, drawer, selectedParagraph, onClose]);

  const bookHighlights = useMemo(
    () => highlights.filter((h) => h.bookId === book.id),
    [highlights, book.id]
  );

  const bookBookmarks = useMemo(
    () => bookmarks.filter((b) => b.bookId === book.id),
    [bookmarks, book.id]
  );

  const isCurrentBookmarked = bookBookmarks.some((b) => b.pageIndex === safePageIdx);

  // Remaining chapter reading time estimate
  const chapterRemainingPages = useMemo(() => {
    return pages.filter(
      (p) => p.chapterIndex === activePage.chapterIndex && p.pageIndex >= safePageIdx
    ).length;
  }, [pages, activePage.chapterIndex, safePageIdx]);

  const minsRemainingInChapter = Math.max(1, chapterRemainingPages * 2);
  const overallPct = Math.round(((safePageIdx + 1) / pages.length) * 100);

  // Global text search results
  const searchResults = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (q.length < 2) return [];
    const hits: { pageIndex: number; chapterTitle: string; snippet: string }[] = [];
    pages.forEach((p) => {
      p.paragraphs.forEach((para) => {
        if (para.text.toLowerCase().includes(q)) {
          hits.push({
            pageIndex: p.pageIndex,
            chapterTitle: p.chapterTitle,
            snippet: para.text,
          });
        }
      });
    });
    return hits;
  }, [pages, searchTerm]);

  const themeCfg = THEME_STYLES[theme];

  const fontClass =
    font === 'serif'
      ? 'font-reader-serif'
      : font === 'dyslexic'
      ? 'font-reader-dyslexic'
      : font === 'mono'
      ? 'font-mono-tech'
      : '';

  const marginClass = isImageHeavyBook || activePage?.isImageHeavy
    ? 'max-w-3xl px-0 sm:px-4'
    : margins === 'compact'
    ? 'max-w-3xl px-4 sm:px-6'
    : margins === 'wide'
    ? 'max-w-xl px-7 sm:px-14'
    : 'max-w-2xl px-5 sm:px-10';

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

  // Find dictionary-matched words inside selected paragraph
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
        className={`rounded-xl px-2.5 py-1.5 -mx-2.5 transition-colors cursor-pointer ${
          existingHl
            ? `${HIGHLIGHT_CLASSES[existingHl.color]} border`
            : isSelected
            ? 'bg-cyan-500/15 ring-1 ring-cyan-400/60'
            : 'hover:bg-slate-500/8'
        }`}
        style={{ fontSize: `${fontSize}px`, lineHeight }}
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

  if (pdfBlobUrl) {
    return (
      <div
        className={`fixed inset-0 z-50 flex flex-col ${themeCfg.bg} ${themeCfg.text}`}
      >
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
          <iframe
            src={pdfBlobUrl}
            title={book.title}
            className="w-full h-full border-0 bg-white"
          />
        </main>
      </div>
    );
  }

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
                {activePage.chapterTitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setDrawer(drawer === 'toc' ? null : 'toc')}
              aria-label="Table of Contents"
              className={`min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center cursor-pointer ${
                drawer === 'toc' ? 'bg-cyan-500/20 text-[#00F2FE]' : 'hover:bg-slate-500/15'
              }`}
            >
              <List className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() =>
                onToggleBookmark({
                  id: `bm-${book.id}-${safePageIdx}`,
                  bookId: book.id,
                  chapterIndex: activePage.chapterIndex,
                  pageIndex: safePageIdx,
                  label: `${activePage.chapterTitle} · Pg ${safePageIdx + 1}`,
                  createdAt: new Date().toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  }),
                })
              }
              aria-label="Toggle bookmark"
              className={`min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center cursor-pointer ${
                isCurrentBookmarked ? 'text-[#00F2FE]' : 'hover:bg-slate-500/15'
              }`}
            >
              <Bookmark
                className={`w-4 h-4 ${isCurrentBookmarked ? 'fill-[#00F2FE]' : ''}`}
              />
            </button>

            <button
              type="button"
              onClick={() => setDrawer(drawer === 'annotations' ? null : 'annotations')}
              aria-label="Highlights and bookmarks"
              className={`min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center cursor-pointer ${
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
              className={`min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center cursor-pointer ${
                drawer === 'search' ? 'bg-cyan-500/20 text-[#00F2FE]' : 'hover:bg-slate-500/15'
              }`}
            >
              <Search className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setDrawer(drawer === 'typography' ? null : 'typography')}
              aria-label="Typography and appearance"
              className={`min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center cursor-pointer ${
                drawer === 'typography'
                  ? 'bg-cyan-500/20 text-[#00F2FE]'
                  : 'hover:bg-slate-500/15'
              }`}
            >
              <Settings2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Reading Viewport */}
      <main
        className="flex-1 overflow-y-auto relative"
        onClick={() => {
          setSelectedParagraph(null);
          if (drawer) setDrawer(null);
          else setHudVisible((v) => !v);
        }}
        onTouchStart={(e) => {
          touchStartX.current = e.touches[0].clientX;
        }}
        onTouchEnd={(e) => {
          if (layoutMode !== 'paginated' || touchStartX.current === null) return;
          const dx = e.changedTouches[0].clientX - touchStartX.current;
          touchStartX.current = null;
          if (dx < -45) setCurrentPageIdx((p) => Math.min(pages.length - 1, p + 1));
          if (dx > 45) setCurrentPageIdx((p) => Math.max(0, p - 1));
        }}
      >
        <div className={`mx-auto py-8 sm:py-12 ${marginClass} ${fontClass}`}>
          {layoutMode === 'paginated' ? (
            <div className="space-y-5 min-h-[60dvh]">
              {activePage.isChapterStart && !activePage.isImageHeavy && (
                <div className="pb-3 border-b border-current/15">
                  <p className={`text-xs font-mono-tech ${themeCfg.muted}`}>
                    {resolvedAuthor}
                  </p>
                  <h2 className="text-xl sm:text-2xl font-bold mt-1">
                    {activePage.chapterTitle}
                  </h2>
                </div>
              )}

              {activePage.html ? (
                <div
                  className={`nocturne-epub-html ${activePage.isImageHeavy ? 'is-image-heavy' : ''}`}
                  style={
                    activePage.isImageHeavy
                      ? undefined
                      : { fontSize: `${fontSize}px`, lineHeight }
                  }
                  dangerouslySetInnerHTML={{ __html: sanitizeReaderHtml(activePage.html) }}
                />
              ) : (
                <>
                  <div className="space-y-4">
                    {activePage.paragraphs.map((p) =>
                      renderParagraph(activePage.chapterIndex, p.paragraphIndex, p.text)
                    )}
                  </div>
                  <p className={`text-[11px] font-mono-tech pt-4 opacity-55 ${themeCfg.muted}`}>
                    Tip: Tap any paragraph to highlight, attach a note, or open the offline dictionary.
                  </p>
                  {liveHtmlNav && (
                    <div className="flex items-center justify-between gap-3 pt-4 border-t border-current/15">
                      <button
                        type="button"
                        disabled={!liveHtmlNav.prevUrl || loadingEpub}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (liveHtmlNav.prevUrl) {
                            setActiveStreamUrl(liveHtmlNav.prevUrl);
                            setCurrentPageIdx(0);
                          }
                        }}
                        className="min-h-[38px] px-3.5 rounded-xl border border-current/25 text-xs font-semibold disabled:opacity-35 cursor-pointer"
                      >
                        ← Previous Chapter
                      </button>
                      <button
                        type="button"
                        disabled={!liveHtmlNav.nextUrl || loadingEpub}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (liveHtmlNav.nextUrl) {
                            setActiveStreamUrl(liveHtmlNav.nextUrl);
                            setCurrentPageIdx(0);
                          }
                        }}
                        className="min-h-[38px] px-3.5 rounded-xl grad-cyan text-slate-950 text-xs font-bold disabled:opacity-35 cursor-pointer"
                      >
                        Next Chapter →
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            /* Vertical Scroll Mode */
            <div className="space-y-10 pb-16">
              {chapters.map((ch, chIdx) => (
                <section key={ch.id} className="space-y-4">
                  {!ch.isImageHeavy && (
                    <h2 className="text-xl sm:text-2xl font-bold pb-2 border-b border-current/15">
                      {ch.title}
                    </h2>
                  )}
                  {ch.html ? (
                    <div
                      className={`nocturne-epub-html ${ch.isImageHeavy ? 'is-image-heavy' : ''}`}
                      style={
                        ch.isImageHeavy
                          ? undefined
                          : { fontSize: `${fontSize}px`, lineHeight }
                      }
                      dangerouslySetInnerHTML={{ __html: sanitizeReaderHtml(ch.html) }}
                    />
                  ) : (
                    ch.paragraphs.map((text, pIdx) => renderParagraph(chIdx, pIdx, text))
                  )}
                </section>
              ))}
            </div>
          )}
        </div>

        {/* Left / Right Paging Edge Buttons (Paginated Mode) */}
        {layoutMode === 'paginated' && (
          <>
            <button
              type="button"
              disabled={safePageIdx === 0}
              onClick={(e) => {
                e.stopPropagation();
                setCurrentPageIdx((p) => Math.max(0, p - 1));
              }}
              aria-label="Previous page"
              className="fixed left-2 sm:left-4 top-1/2 -translate-y-1/2 z-20 min-w-[44px] min-h-[44px] rounded-full bg-black/25 backdrop-blur-md border border-white/15 flex items-center justify-center text-current disabled:opacity-20 cursor-pointer hover:bg-black/40"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              disabled={safePageIdx === pages.length - 1}
              onClick={(e) => {
                e.stopPropagation();
                setCurrentPageIdx((p) => Math.min(pages.length - 1, p + 1));
              }}
              aria-label="Next page"
              className="fixed right-2 sm:right-4 top-1/2 -translate-y-1/2 z-20 min-w-[44px] min-h-[44px] rounded-full bg-black/25 backdrop-blur-md border border-white/15 flex items-center justify-center text-current disabled:opacity-20 cursor-pointer hover:bg-black/40"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </>
        )}
      </main>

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

          {/* Instant Offline Dictionary Lookup */}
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

      {/* Drawers (TOC / Annotations / Search / Typography) */}
      {drawer && (
        <div
          className="fixed inset-x-0 reader-drawer-top z-40 max-h-[68dvh] overflow-y-auto border-b border-cyan-500/40 glass-panel-elevated text-slate-900 dark:text-white shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="max-w-2xl mx-auto p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE]" />
                <span>
                  {drawer === 'toc'
                    ? 'Table of Contents'
                    : drawer === 'annotations'
                    ? 'Bookmarks & Highlights'
                    : drawer === 'search'
                    ? 'Global Text Search'
                    : 'Typography & Night Mode'}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setDrawer(null)}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {drawer === 'toc' && (
              <div className="space-y-1.5">
                {chapterTicks.map((tick) => (
                  <button
                    key={tick.chapterIndex}
                    type="button"
                    onClick={() => {
                      setCurrentPageIdx(tick.pageIndex);
                      setDrawer(null);
                    }}
                    className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-left flex items-center justify-between text-xs sm:text-sm cursor-pointer ${
                      activePage.chapterIndex === tick.chapterIndex
                        ? 'bg-cyan-500/18 text-cyan-700 dark:text-[#00F2FE] font-bold'
                        : 'hover:bg-slate-500/10'
                    }`}
                  >
                    <span>{tick.title}</span>
                    <span className="font-mono-tech text-xs opacity-75">
                      Pg {tick.pageIndex + 1}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {drawer === 'annotations' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <p className="text-xs font-mono-tech text-slate-500 dark:text-slate-400">
                    Bookmarks ({bookBookmarks.length})
                  </p>
                  {bookBookmarks.length === 0 ? (
                    <p className="text-xs text-slate-400">
                      Tap the bookmark icon in the top bar to save any page.
                    </p>
                  ) : (
                    bookBookmarks.map((bm) => (
                      <button
                        key={bm.id}
                        type="button"
                        onClick={() => {
                          setCurrentPageIdx(bm.pageIndex);
                          setDrawer(null);
                        }}
                        className="w-full p-2.5 rounded-xl bg-white/50 dark:bg-[#0D1122] border border-slate-200 dark:border-[#22263F] flex items-center justify-between text-xs cursor-pointer"
                      >
                        <span className="font-semibold">{bm.label}</span>
                        <span className="font-mono-tech text-cyan-600 dark:text-[#00F2FE]">
                          {bm.createdAt}
                        </span>
                      </button>
                    ))
                  )}
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-mono-tech text-slate-500 dark:text-slate-400">
                    Highlights &amp; Notes ({bookHighlights.length})
                  </p>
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
              </div>
            )}

            {drawer === 'search' && (
              <div className="space-y-3">
                <input
                  type="text"
                  autoFocus
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search words across all chapters (e.g. orbital, archive)..."
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-sm focus:outline-none focus:border-[#00F2FE]"
                />
                <div className="max-h-56 overflow-y-auto space-y-2">
                  {searchTerm.trim().length < 2 ? (
                    <p className="text-xs text-slate-400">
                      Type at least 2 characters to search the full book.
                    </p>
                  ) : searchResults.length === 0 ? (
                    <p className="text-xs text-slate-400">No matches found.</p>
                  ) : (
                    searchResults.map((hit, i) => (
                      <button
                        key={`${hit.pageIndex}-${i}`}
                        type="button"
                        onClick={() => {
                          setLayoutMode('paginated');
                          setCurrentPageIdx(hit.pageIndex);
                          setDrawer(null);
                        }}
                        className="w-full p-3 rounded-xl text-left bg-white/60 dark:bg-[#0D1122] border border-slate-200 dark:border-[#22263F] hover:border-[#00F2FE] cursor-pointer space-y-1"
                      >
                        <p className="text-[11px] font-mono-tech text-cyan-600 dark:text-[#00F2FE]">
                          {hit.chapterTitle} · Page {hit.pageIndex + 1}
                        </p>
                        <p className="text-xs line-clamp-2">{hit.snippet}</p>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            {drawer === 'typography' && (
              <div className="space-y-4">
                {/* Reader Night Themes */}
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
                        className={`min-h-[42px] px-3 rounded-xl text-xs font-semibold border cursor-pointer ${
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

                {/* Font Selection */}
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
                        className={`min-h-[40px] rounded-xl text-xs font-semibold border cursor-pointer ${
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

                {/* Size & Line Height Sliders */}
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

                {/* Margins & Flow Mode */}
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
                      Reading Flow
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          { id: 'paginated', label: 'Horizontal Pages' },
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

      {/* Bottom Persistent Slim Scrubber with Chapter Marker Ticks */}
      <footer
        className={`sticky bottom-0 z-30 pb-safe border-t ${themeCfg.border} ${themeCfg.surface} backdrop-blur-md px-4 pt-2.5`}
      >
        <div className="max-w-3xl mx-auto pb-2.5 space-y-1.5">
          <div className="relative flex items-center">
            {/* Chapter Marker Ticks */}
            <div className="absolute inset-x-2 top-1/2 -translate-y-1/2 pointer-events-none h-2.5">
              {chapterTicks.map((t) => (
                <span
                  key={t.chapterIndex}
                  className="absolute top-0 w-0.5 h-2.5 bg-[#00F2FE]/65 rounded-full"
                  style={{ left: `${t.pct}%` }}
                />
              ))}
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(0, pages.length - 1)}
              value={safePageIdx}
              onChange={(e) => setCurrentPageIdx(Number(e.target.value))}
              aria-label="Page scrubber"
              className="w-full nocturne-range relative z-10"
            />
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono-tech">
            <span>
              Page {safePageIdx + 1} of {pages.length} · {overallPct}%
            </span>
            <span className={themeCfg.muted}>
              ~{minsRemainingInChapter} min left in chapter
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
};
