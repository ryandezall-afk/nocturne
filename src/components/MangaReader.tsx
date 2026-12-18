import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns2,
  Contrast,
  Crop,
  List,
  Maximize2,
  RotateCw,
  Settings2,
  Square,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { BookmarkItem, ChapterProgressEntry, LibraryBook, MangaPageSpec } from '../types/nocturne';
import { getBookBlobWithDeviceFallback } from '../services/deviceFolder';
import { getChapterBlob } from '../services/localVault';
import { extractCbzPageUrls } from '../services/archiveParser';
import { fetchImageAsBlobUrl, SourceHttpError } from '../services/sources/http';
import {
  fetchAdapterChapters,
  fetchAdapterStreamPages,
  fetchKavitaChapterPages,
  fetchKavitaSeriesChapters,
  fetchKomgaBookPages,
  fetchKomgaSeriesChapters,
  fetchKomgaSeriesPages,
  fetchMangaDexChapterPages,
  fetchMangaDexChapters,
  streamHtmlMangaPages,
} from '../services/api';
import { getBuiltinAdapter, getImageRefererForUrl } from '../services/sources/registry';
import type { SourceChapter } from '../services/sources/types';
import {
  clampPageInChapter,
  formatChapterPageCounter,
  getChapterReadStatus,
  getDefaultMangaReadingMode,
  resolvePagedNavigation,
  stepPageInChapter,
} from '../services/readerUtils';

interface MangaReaderProps {
  book: LibraryBook;
  bookmarks?: BookmarkItem[];
  onClose: () => void;
  onUpdateProgress: (
    bookId: string,
    progress: number,
    chapterUpdate?: ChapterProgressEntry & { chapterIndex?: number; totalChapters?: number }
  ) => void;
  onToggleBookmark?: (item: BookmarkItem) => void;
  onRecordReadingActivity?: (event: {
    bookId: string;
    secondsDelta?: number;
    pagesTurned?: number;
  }) => void;
}

type ReadDirection = 'rtl' | 'ltr' | 'webtoon';
type RotationLock = 'auto' | 'portrait' | 'landscape';
type HudPanel = null | 'contents' | 'bookmarks' | 'settings';

/**
 * High-craft bespoke B&W ink & halftone manga page renderer.
 * Renders dynamic multi-panel Japanese cyberpunk artwork with speech bubbles & SFX.
 */
interface PageFetchErrorInfo {
  url: string;
  status?: number;
  message: string;
}

interface RealMangaPage extends MangaPageSpec {
  imageUrl?: string;
  isLoadingRemote?: boolean;
  fetchError?: PageFetchErrorInfo;
}

const MangaPageCanvas: React.FC<{
  page: RealMangaPage;
  contrastBoost: number;
  trimMargins: boolean;
  splitHalf?: 'right' | 'left' | null;
  thumbnail?: boolean;
  onRetryPage?: () => void;
}> = ({
  page,
  contrastBoost,
  trimMargins,
  splitHalf = null,
  thumbnail = false,
  onRetryPage,
}) => {
  if (page.fetchError) {
    if (thumbnail) {
      return (
        <div className="relative bg-[#141726] h-full w-9 flex items-center justify-center text-[9px] font-mono-tech text-rose-400">
          !
        </div>
      );
    }
    return (
      <div className="relative bg-[#09090B] border border-rose-500/35 rounded-xl p-6 select-none flex flex-col items-center justify-center text-center gap-3 w-full min-h-[360px] max-w-md mx-auto">
        <p className="text-sm font-bold text-rose-300">
          Failed to load Page {page.pageNumber}
        </p>
        <p className="text-xs text-slate-400">
          {page.fetchError.status
            ? `HTTP ${page.fetchError.status} from image CDN`
            : page.fetchError.message}
        </p>
        {onRetryPage && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRetryPage();
            }}
            className="px-3 py-1.5 rounded-lg bg-violet-500/25 border border-violet-400/50 text-xs font-semibold text-white hover:bg-violet-500/35 cursor-pointer"
          >
            Retry Page
          </button>
        )}
        <details
          className="w-full text-left bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-[11px] font-mono-tech text-slate-400"
          onClick={(e) => e.stopPropagation()}
        >
          <summary className="cursor-pointer text-slate-300 select-none">
            Debug details{page.fetchError.status ? ` (HTTP ${page.fetchError.status})` : ''}
          </summary>
          <div className="mt-1.5 space-y-1 break-all">
            {page.fetchError.status !== undefined && (
              <div>Status: HTTP {page.fetchError.status}</div>
            )}
            <div>URL: {page.fetchError.url}</div>
            <div>Error: {page.fetchError.message}</div>
          </div>
        </details>
      </div>
    );
  }

  if (page.isLoadingRemote) {
    if (thumbnail) {
      return (
        <div className="relative bg-[#141726] h-full w-9 flex items-center justify-center">
          <div className="w-3 h-3 rounded-full border border-cyan-400/50 border-t-transparent animate-spin" />
        </div>
      );
    }
    return (
      <div className="relative bg-[#09090B] select-none flex flex-col items-center justify-center gap-2.5 w-full min-h-[360px] h-full">
        <div className="w-7 h-7 rounded-full border-2 border-[#00F2FE]/40 border-t-[#00F2FE] animate-spin" />
        <span className="text-[11px] font-mono-tech text-slate-400">
          Loading page {page.pageNumber}...
        </span>
      </div>
    );
  }

  if (page.imageUrl) {
    return (
      <div
        className={`relative bg-[#09090B] overflow-hidden select-none flex items-center justify-center ${
          trimMargins ? 'p-0' : thumbnail ? 'p-0.5' : 'p-1 sm:p-2'
        } ${thumbnail ? 'h-full w-9' : 'w-full h-full'}`}
        style={{ filter: `contrast(${contrastBoost}%)` }}
      >
        <img
          src={page.imageUrl}
          alt={`Page ${page.pageNumber}`}
          loading={thumbnail ? 'lazy' : 'eager'}
          draggable={false}
          className="max-w-full max-h-full w-auto h-full object-contain"
        />
      </div>
    );
  }

  const isSpread = !!page.isDoubleSpread && !splitHalf;
  const viewBox =
    splitHalf === 'right'
      ? '400 0 400 560'
      : splitHalf === 'left'
      ? '0 0 400 560'
      : isSpread
      ? '0 0 800 560'
      : '0 0 400 560';

  const W = isSpread ? 800 : 400;
  const H = 560;

  return (
    <div
      className={`relative bg-[#F7F7F5] text-[#09090B] overflow-hidden select-none ${
        trimMargins ? 'p-0' : thumbnail ? 'p-0.5' : 'p-2 sm:p-3'
      }`}
      style={{
        filter: `contrast(${contrastBoost}%)`,
        aspectRatio: isSpread ? '800 / 560' : '400 / 560',
      }}
    >
      <svg
        viewBox={viewBox}
        className="w-full h-full block bg-[#FAF9F5]"
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <pattern
            id={`dots-${page.id}-${thumbnail ? 't' : 'f'}`}
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
          >
            <circle cx="2" cy="2" r="1.2" fill="#18181B" opacity="0.22" />
          </pattern>
          <pattern
            id={`hatch-${page.id}-${thumbnail ? 't' : 'f'}`}
            width="8"
            height="8"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(35)"
          >
            <line x1="0" y1="0" x2="0" y2="8" stroke="#09090B" strokeWidth="1.2" opacity="0.24" />
          </pattern>
        </defs>

        {/* Outer Manga Ink Border */}
        <rect
          x="10"
          y="10"
          width={W - 20}
          height={H - 20}
          fill="#FFFFFF"
          stroke="#09090B"
          strokeWidth="4"
        />

        {/* Dynamic Scene Panels */}
        {page.sceneType === 'cityscape' && (
          <>
            <rect x="20" y="20" width="360" height="290" fill="#111217" stroke="#09090B" strokeWidth="3" />
            <rect x="20" y="20" width="360" height="290" fill={`url(#dots-${page.id}-${thumbnail ? 't' : 'f'})`} />
            {/* Megastructure towers */}
            <rect x="42" y="120" width="44" height="190" fill="#09090B" stroke="#E4E4E7" strokeWidth="1.5" />
            <rect x="96" y="72" width="62" height="238" fill="#18181B" stroke="#F4F4F5" strokeWidth="1.5" />
            <rect x="172" y="102" width="54" height="208" fill="#09090B" stroke="#E4E4E7" strokeWidth="1.5" />
            <rect x="240" y="54" width="76" height="256" fill="#18181B" stroke="#F4F4F5" strokeWidth="1.5" />
            <circle cx="198" cy="70" r="24" fill="#FAF9F5" />
            {/* Lower two action panels */}
            <rect x="20" y="324" width="172" height="216" fill={`url(#hatch-${page.id}-${thumbnail ? 't' : 'f'})`} stroke="#09090B" strokeWidth="3" />
            <polygon points="36,520 112,354 176,520" fill="#09090B" />
            <rect x="204" y="324" width="176" height="216" fill="#09090B" stroke="#09090B" strokeWidth="3" />
            <line x1="204" y1="432" x2="380" y2="390" stroke="#FAF9F5" strokeWidth="3" />
            <circle cx="292" cy="432" r="34" fill="none" stroke="#FAF9F5" strokeWidth="2.5" />
          </>
        )}

        {(page.sceneType === 'spread-bridge' || page.sceneType === 'spread-megastructure') && (
          <>
            <rect x="20" y="20" width="760" height="520" fill="#0E0F14" stroke="#09090B" strokeWidth="4" />
            <rect x="20" y="20" width="760" height="520" fill={`url(#dots-${page.id}-${thumbnail ? 't' : 'f'})`} />
            {/* Dramatic perspective speedlines & bridge/megastructure spans */}
            {Array.from({ length: 18 }, (_, i) => (
              <line
                key={i}
                x1="400"
                y1="260"
                x2={i * 48}
                y2={i % 2 === 0 ? 20 : 540}
                stroke="#FAF9F5"
                strokeWidth="1.2"
                opacity="0.32"
              />
            ))}
            <polygon points="20,440 400,260 780,440 780,540 20,540" fill="#18181B" stroke="#FAF9F5" strokeWidth="2.5" />
            <line x1="20" y1="360" x2="780" y2="360" stroke="#FAF9F5" strokeWidth="3" />
            <rect x="140" y="88" width="120" height="272" fill="#09090B" stroke="#FAF9F5" strokeWidth="2" />
            <rect x="540" y="64" width="134" height="296" fill="#09090B" stroke="#FAF9F5" strokeWidth="2" />
            <circle cx="400" cy="240" r="68" fill="#FAF9F5" />
            <circle cx="400" cy="240" r="46" fill="#09090B" />
            {/* Center gutter crease */}
            <line x1="400" y1="10" x2="400" y2="550" stroke="#09090B" strokeWidth="3" strokeDasharray="6 4" opacity="0.5" />
          </>
        )}

        {page.sceneType !== 'cityscape' &&
          page.sceneType !== 'spread-bridge' &&
          page.sceneType !== 'spread-megastructure' && (
            <>
              {/* Top Wide Panel */}
              <rect x="20" y="20" width="360" height="190" fill={`url(#dots-${page.id}-${thumbnail ? 't' : 'f'})`} stroke="#09090B" strokeWidth="3" />
              <path
                d="M20 170 L145 78 L250 142 L380 56 L380 210 L20 210 Z"
                fill="#111217"
              />
              <circle cx="292" cy="86" r="22" fill="#FFFFFF" stroke="#09090B" strokeWidth="3" />
              {/* Middle Dramatic Diagonal Split */}
              <polygon
                points="20,224 380,224 380,350 20,392"
                fill="#09090B"
                stroke="#09090B"
                strokeWidth="3"
              />
              <line x1="20" y1="316" x2="380" y2="262" stroke="#FAF9F5" strokeWidth="4" />
              <line x1="20" y1="336" x2="380" y2="288" stroke="#FAF9F5" strokeWidth="1.5" />
              {/* Bottom Character / Action Panel */}
              <polygon
                points="20,406 380,364 380,540 20,540"
                fill={`url(#hatch-${page.id}-${thumbnail ? 't' : 'f'})`}
                stroke="#09090B"
                strokeWidth="3"
              />
              <circle cx="195" cy="466" r="54" fill="#FFFFFF" stroke="#09090B" strokeWidth="3.5" />
              <path d="M164 460 Q195 432 226 460" fill="none" stroke="#09090B" strokeWidth="4" />
              <rect x="176" y="472" width="38" height="12" fill="#09090B" />
            </>
          )}

        {/* Stylized Manga SFX */}
        {!thumbnail && page.sfx && (
          <text
            x={W / 2}
            y={H / 2 + 12}
            textAnchor="middle"
            fontSize="30"
            fontWeight="900"
            letterSpacing="4"
            fill="#FFFFFF"
            stroke="#09090B"
            strokeWidth="5"
            paintOrder="stroke"
          >
            {page.sfx}
          </text>
        )}

        {/* Chapter/Scene Caption Box */}
        {!thumbnail && page.caption && (
          <g>
            <rect
              x="28"
              y="28"
              width={Math.min(W - 56, page.caption.length * 7.8 + 20)}
              height="26"
              fill="#09090B"
            />
            <text
              x="38"
              y="45"
              fill="#FFFFFF"
              fontSize="11"
              fontFamily="JetBrains Mono, monospace"
              fontWeight="700"
            >
              {page.caption}
            </text>
          </g>
        )}

        {/* Speech Bubbles */}
        {!thumbnail &&
          page.bubbles.map((b, idx) => {
            const bx = (b.x / 100) * W;
            const by = (b.y / 100) * H;
            const boxW = Math.min(182, Math.max(122, b.text.length * 3.1));
            const clampedX = Math.max(boxW / 2 + 18, Math.min(W - boxW / 2 - 18, bx));
            const clampedY = Math.max(54, Math.min(H - 54, by));
            return (
              <g key={idx}>
                <rect
                  x={clampedX - boxW / 2}
                  y={clampedY - 30}
                  width={boxW}
                  height="60"
                  rx="18"
                  fill="#FFFFFF"
                  stroke="#09090B"
                  strokeWidth="2.5"
                />
                <foreignObject
                  x={clampedX - boxW / 2 + 8}
                  y={clampedY - 26}
                  width={boxW - 16}
                  height="52"
                >
                  <div
                    style={{
                      fontSize: '10px',
                      lineHeight: '1.25',
                      fontWeight: 700,
                      color: '#09090B',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      textAlign: 'center',
                      height: '100%',
                    }}
                  >
                    {b.text}
                  </div>
                </foreignObject>
              </g>
            );
          })}

        {/* Page Number Folio */}
        <text
          x={W - 22}
          y={H - 18}
          textAnchor="end"
          fontSize="10"
          fontFamily="JetBrains Mono, monospace"
          fontWeight="700"
          fill="#52525B"
        >
          {String(page.pageNumber).padStart(2, '0')}
        </text>
      </svg>
    </div>
  );
};

interface StreamChapterEntry {
  id: string;
  title: string;
  source: 'mangadex' | 'komga' | 'kavita' | 'adapter';
  sourceId?: string;
  sourceName?: string;
  mangadexChapterId?: string;
  pagesCount?: number;
  adapterChapter?: SourceChapter;
}

export const MangaReader: React.FC<MangaReaderProps> = ({
  book,
  bookmarks = [],
  onClose,
  onUpdateProgress,
  onToggleBookmark,
  onRecordReadingActivity,
}) => {
  const [imageUrls, setImageUrls] = useState<string[]>(book.pageImageUrls ?? []);
  const [streamChapters, setStreamChapters] = useState<StreamChapterEntry[]>([]);
  const [activeChapterIdx, setActiveChapterIdx] = useState<number>(0);
  const [isStreamingRemote, setIsStreamingRemote] = useState(false);
  const [sourceReferer, setSourceReferer] = useState<string | undefined>(undefined);
  const [blobWindowMap, setBlobWindowMap] = useState<Record<number, string>>({});
  const [pageFetchErrors, setPageFetchErrors] = useState<Record<number, PageFetchErrorInfo>>({});
  const [retryCounter, setRetryCounter] = useState(0);
  const blobWindowRef = useRef<Map<number, string>>(new Map());
  const inFlightPagesRef = useRef<Set<number>>(new Set());
  const [loadingPages, setLoadingPages] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageErrorDebug, setPageErrorDebug] = useState<PageFetchErrorInfo | null>(null);
  const [pageIdx, setPageIdx] = useState(0);
  const [direction, setDirection] = useState<ReadDirection>(() => getDefaultMangaReadingMode(book));
  const [activePanel, setActivePanel] = useState<HudPanel>(null);
  const verticalScrollRef = useRef<HTMLElement | null>(null);
  const pageElementRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const pendingTargetPageRef = useRef<number | 'last' | null>(null);
  const programmaticScrollUntilRef = useRef<number>(0);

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
    if (prev && prev.chapterIdx === activeChapterIdx && prev.page !== pageIdx) {
      readingActivityCbRef.current?.({ bookId: book.id, pagesTurned: 1 });
    }
    lastTrackedPageRef.current = { chapterIdx: activeChapterIdx, page: pageIdx };
  }, [book.id, activeChapterIdx, pageIdx]);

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

  const scrollVerticalToPage = useCallback((targetIdx: number, behavior: ScrollBehavior = 'smooth') => {
    const el = pageElementRefs.current.get(targetIdx);
    if (el) {
      programmaticScrollUntilRef.current = Date.now() + 450;
      el.scrollIntoView({ behavior, block: 'start' });
    } else if (verticalScrollRef.current && targetIdx === 0) {
      programmaticScrollUntilRef.current = Date.now() + 450;
      verticalScrollRef.current.scrollTo({ top: 0, behavior });
    }
  }, []);

  const revokeAllWindowBlobs = () => {
    blobWindowRef.current.forEach((u) => URL.revokeObjectURL(u));
    blobWindowRef.current.clear();
    inFlightPagesRef.current.clear();
    setBlobWindowMap({});
    setPageFetchErrors({});
  };

  const retryRemotePage = (idx: number) => {
    setPageFetchErrors((prev) => {
      if (!(idx in prev)) return prev;
      const next = { ...prev };
      delete next[idx];
      return next;
    });
    inFlightPagesRef.current.delete(idx);
    setRetryCounter((c) => c + 1);
  };

  // Load chapter list (for remote streaming) OR local CBZ pages (zero writes to localVault)
  useEffect(() => {
    let cancelled = false;
    const createdCbzObjectUrls: string[] = [];

    revokeAllWindowBlobs();
    setStreamChapters([]);
    setActiveChapterIdx(0);
    setPageIdx(0);

    if (book.pageImageUrls && book.pageImageUrls.length > 0) {
      setImageUrls(book.pageImageUrls);
      setIsStreamingRemote(book.pageImageUrls.some((u) => /^https?:\/\//i.test(u)));
      setPageError(null);
      return;
    }

    setLoadingPages(true);
    setPageError(null);
    setPageErrorDebug(null);
    setSourceReferer(
      book.sourceId ? getBuiltinAdapter(book.sourceId)?.imageReferer : undefined
    );

    void (async () => {
      try {
        const blob = await getBookBlobWithDeviceFallback(book);
        if (blob) {
          const urls = await extractCbzPageUrls(blob);
          createdCbzObjectUrls.push(...urls);
          if (!cancelled) {
            setIsStreamingRemote(false);
            if (urls.length > 0) {
              const saved = getSavedPageForChapter(`${book.id}-ch-1`, 0);
              pendingTargetPageRef.current = saved > 0 ? saved : 0;
              setImageUrls(urls);
            } else setPageError('No image pages found inside this CBZ archive.');
          }
          return;
        }

        // 0. Multi-source seriesChapters manifest (supports mixed-source series & per-chapter offline CBZ blobs)
        if (book.seriesChapters && book.seriesChapters.length > 0) {
          const entries: StreamChapterEntry[] = book.seriesChapters.map((sc) => {
            const effSourceId = sc.sourceId || book.sourceId || 'direct';
            const isMd = Boolean(sc.mangadexChapterId) || effSourceId === 'mangadex';
            const adapter = !isMd ? getBuiltinAdapter(effSourceId) : undefined;
            const referer =
              adapter?.imageReferer ||
              (sc.chapterUrl ? getImageRefererForUrl(sc.chapterUrl, effSourceId) : undefined);
            return {
              id: sc.id,
              title: sc.title,
              source: isMd ? 'mangadex' : 'adapter',
              sourceId: effSourceId,
              sourceName: sc.sourceName,
              mangadexChapterId: sc.mangadexChapterId,
              adapterChapter:
                !isMd && sc.chapterUrl
                  ? {
                      id: sc.chapterId || sc.id,
                      sourceId: effSourceId,
                      title: sc.title,
                      chapterNumber:
                        sc.chapterNumber !== undefined ? String(sc.chapterNumber) : undefined,
                      url: sc.chapterUrl,
                      headers: referer ? { Referer: referer } : undefined,
                    }
                  : undefined,
            };
          });

          const requestedUrl = (book.streamUrl || book.lastReadChapterUrl || '').trim();
          const matchedIdx = book.lastReadChapterId
            ? entries.findIndex(
                (e) =>
                  e.id === book.lastReadChapterId ||
                  (e.mangadexChapterId && e.mangadexChapterId === book.lastReadChapterId)
              )
            : requestedUrl
              ? entries.findIndex(
                  (e) =>
                    e.adapterChapter?.url === requestedUrl ||
                    (e.adapterChapter?.url &&
                      e.adapterChapter.url.replace(/\/+$/, '') === requestedUrl.replace(/\/+$/, ''))
                )
              : book.currentChapter && book.currentChapter > 1
                ? Math.min(entries.length - 1, book.currentChapter - 1)
                : 0;
          const startIdx = matchedIdx >= 0 ? matchedIdx : 0;
          const target = entries[startIdx];

          if (!cancelled) {
            setStreamChapters(entries);
            setActiveChapterIdx(startIdx);
            const saved = getSavedPageForChapter(target.id, startIdx);
            pendingTargetPageRef.current = saved > 0 ? saved : 0;
          }

          // Prefer per-chapter offline CBZ blob in localVault if downloaded
          const offlineChapterBlob = await getChapterBlob(book.id, target.id);
          if (offlineChapterBlob) {
            const urls = await extractCbzPageUrls(offlineChapterBlob);
            createdCbzObjectUrls.push(...urls);
            if (!cancelled) {
              setIsStreamingRemote(false);
              if (urls.length > 0) setImageUrls(urls);
              else setPageError(`Offline chapter archive for ${target.title} had no pages.`);
            }
            return;
          }

          let urls: string[] = [];
          if (target.source === 'mangadex') {
            setSourceReferer('https://mangadex.org/');
            urls = await fetchMangaDexChapterPages(target.mangadexChapterId || target.id);
          } else if (target.source === 'adapter' && target.sourceId && target.adapterChapter) {
            const adapter = getBuiltinAdapter(target.sourceId);
            setSourceReferer(target.adapterChapter.headers?.Referer || adapter?.imageReferer);
            urls = await fetchAdapterStreamPages(target.sourceId, target.adapterChapter);
          }
          if (!cancelled) {
            setIsStreamingRemote(true);
            if (urls.length > 0) setImageUrls(urls);
            else setPageError(`No pages returned for ${target.title}.`);
          }
          return;
        }

        // 1. Komga server streaming (with chapter list)
        if (book.komgaSeriesId) {
          const chs = await fetchKomgaSeriesChapters(book.komgaSeriesId);
          if (chs.length > 0 && !cancelled) {
            const entries: StreamChapterEntry[] = chs.map((c) => ({
              id: c.id,
              title: c.title,
              source: 'komga',
              pagesCount: c.pagesCount,
            }));
            setStreamChapters(entries);
            setIsStreamingRemote(true);
            const urls = await fetchKomgaBookPages(chs[0].id, chs[0].pagesCount);
            if (!cancelled) {
              if (urls.length > 0) setImageUrls(urls);
              else setPageError('No readable pages found on Komga for this series.');
            }
            return;
          }
          const urls = await fetchKomgaSeriesPages(book.komgaSeriesId);
          if (!cancelled) {
            setIsStreamingRemote(true);
            if (urls.length > 0) setImageUrls(urls);
            else setPageError('No readable pages found on Komga for this series.');
          }
          return;
        }

        // 2. Kavita server streaming (with chapter list)
        if (book.kavitaSeriesId) {
          const chs = await fetchKavitaSeriesChapters(book.kavitaSeriesId);
          if (chs.length > 0 && !cancelled) {
            const entries: StreamChapterEntry[] = chs.map((c) => ({
              id: c.id,
              title: c.title,
              source: 'kavita',
              pagesCount: c.pagesCount,
            }));
            setStreamChapters(entries);
            setIsStreamingRemote(true);
            const urls = await fetchKavitaChapterPages(chs[0].id, chs[0].pagesCount);
            if (!cancelled) {
              if (urls.length > 0) setImageUrls(urls);
              else setPageError('No readable pages found on Kavita for this series.');
            }
            return;
          }
        }

        // 3. MangaDex direct zero-storage streaming (with chapter list & Next/Prev chapter)
        if (book.mangadexMangaId || book.mangadexChapterId) {
          let entries: StreamChapterEntry[] = [];
          let startIndex = 0;
          if (book.mangadexMangaId) {
            const chapters = await fetchMangaDexChapters(book.mangadexMangaId);
            entries = chapters.map((c) => ({
              id: c.id,
              title: c.title,
              source: 'mangadex',
            }));
            if (book.mangadexChapterId) {
              const found = entries.findIndex((e) => e.id === book.mangadexChapterId);
              if (found >= 0) startIndex = found;
            }
          }
            const targetChapterId = book.mangadexChapterId || entries[startIndex]?.id;
          if (targetChapterId) {
            if (!cancelled && entries.length > 0) {
              setStreamChapters(entries);
              setActiveChapterIdx(startIndex);
            }
            const saved = getSavedPageForChapter(targetChapterId, startIndex);
            pendingTargetPageRef.current = saved > 0 ? saved : 0;
            const urls = await fetchMangaDexChapterPages(targetChapterId);
            if (!cancelled) {
              setIsStreamingRemote(true);
              if (urls.length > 0) setImageUrls(urls);
              else setPageError('MangaDex returned no pages for this chapter.');
            }
            return;
          }
        }

        // 3b. Built-in Manga source adapter streaming (Weeb Central, MangaBat, MangaPill, MangaKatana)
        const builtinMangaAdapter = book.sourceId ? getBuiltinAdapter(book.sourceId) : undefined;
        if (
          builtinMangaAdapter &&
          builtinMangaAdapter.category === 'manga' &&
          builtinMangaAdapter.id !== 'mangadex' &&
          builtinMangaAdapter.getStreamPages
        ) {
          const requestedUrl = (book.streamUrl || book.sourceUrl || '').trim();
          const chs = builtinMangaAdapter.getChapters
            ? await fetchAdapterChapters(book).catch(() => [] as SourceChapter[])
            : [];
          if (chs.length > 0 && !cancelled) {
            const entries: StreamChapterEntry[] = chs.map((c) => ({
              id: c.id,
              title: c.title,
              source: 'adapter',
              sourceId: builtinMangaAdapter.id,
              adapterChapter: c,
            }));
            const requestedUrl = (book.streamUrl || book.lastReadChapterUrl || book.sourceUrl || '').trim();
            const matchedIdx = requestedUrl
              ? chs.findIndex(
                  (c) =>
                    c.url === requestedUrl ||
                    c.url.replace(/\/+$/, '') === requestedUrl.replace(/\/+$/, '') ||
                    (book.lastReadChapterId && c.id === book.lastReadChapterId)
                )
              : book.lastReadChapterId
                ? chs.findIndex((c) => c.id === book.lastReadChapterId)
                : -1;
            const startIdx = matchedIdx >= 0 ? matchedIdx : 0;
            const targetChapter = chs[startIdx];
            setStreamChapters(entries);
            setActiveChapterIdx(startIdx);
            const saved = getSavedPageForChapter(targetChapter.id, startIdx);
            pendingTargetPageRef.current = saved > 0 ? saved : 0;
            setSourceReferer(
              targetChapter.headers?.Referer || builtinMangaAdapter.imageReferer
            );
            const urls = await fetchAdapterStreamPages(builtinMangaAdapter.id, targetChapter);
            if (!cancelled) {
              setIsStreamingRemote(true);
              if (urls.length > 0) setImageUrls(urls);
              else setPageError(`${builtinMangaAdapter.name} returned no pages for this chapter.`);
            }
            return;
          }

          // Fallback when opened directly from a chapter URL without a parent series list
          if (requestedUrl && /^https?:\/\//i.test(requestedUrl) && !cancelled) {
            const directChapter: SourceChapter = {
              id: book.id,
              sourceId: builtinMangaAdapter.id,
              title: book.title,
              url: requestedUrl,
              headers: builtinMangaAdapter.imageReferer
                ? { Referer: builtinMangaAdapter.imageReferer }
                : undefined,
            };
            setSourceReferer(builtinMangaAdapter.imageReferer);
            const urls = await fetchAdapterStreamPages(builtinMangaAdapter.id, directChapter);
            if (!cancelled) {
              setIsStreamingRemote(true);
              if (urls.length > 0) setImageUrls(urls);
              else setPageError(`${builtinMangaAdapter.name} returned no pages for this chapter.`);
            }
            return;
          }
        }

        // 4. HTML manga source streaming
        const remoteHtmlUrl = book.streamUrl || book.sourceUrl;
        if (remoteHtmlUrl && /^https?:\/\//i.test(remoteHtmlUrl)) {
          try {
            setSourceReferer(
              getImageRefererForUrl(remoteHtmlUrl, book.sourceId) ??
                `${new URL(remoteHtmlUrl).origin}/`
            );
          } catch {
            // ignore invalid URL
          }
          const urls = await streamHtmlMangaPages(remoteHtmlUrl);
          if (!cancelled) {
            setIsStreamingRemote(true);
            if (urls.length > 0) setImageUrls(urls);
            else setPageError('No manga page images found at this source URL.');
          }
          return;
        }

        if (!cancelled && (!book.mangaPages || book.mangaPages.length === 0)) {
          setPageError('No local CBZ archive or remote manga stream available for this title.');
        }
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'Unable to load manga pages.';
          setPageError(msg);
          if (err instanceof SourceHttpError) {
            setPageErrorDebug({
              url: err.url,
              status: err.status,
              message: err.message,
            });
          } else {
            const fallbackUrl = book.streamUrl || book.sourceUrl || '';
            if (fallbackUrl) {
              setPageErrorDebug({ url: fallbackUrl, message: msg });
            }
          }
        }
      } finally {
        if (!cancelled) setLoadingPages(false);
      }
    })();

    return () => {
      cancelled = true;
      for (const u of createdCbzObjectUrls) {
        URL.revokeObjectURL(u);
      }
      revokeAllWindowBlobs();
    };
  }, [
    book.id,
    book.komgaSeriesId,
    book.kavitaSeriesId,
    book.mangadexMangaId,
    book.mangadexChapterId,
    book.streamUrl,
    book.sourceUrl,
    book.pageImageUrls,
    book.mangaPages,
  ]);

  // Route all remote manga page image fetches through @tauri-apps/plugin-http
  // (via fetchImageAsBlobUrl) with per-source Referer + Chrome Android User-Agent headers.
  // Never fall back to raw `<img src={remoteUrl} referrerPolicy="no-referrer" />`.
  useEffect(() => {
    if (!isStreamingRemote || imageUrls.length === 0) return;
    let cancelled = false;
    const isWebtoon = direction === 'webtoon';
    const minKeep = isWebtoon ? 0 : Math.max(0, pageIdx - 1);
    const maxKeep = isWebtoon
      ? imageUrls.length - 1
      : Math.min(imageUrls.length - 1, pageIdx + 3);

    // Revoke any ObjectURLs outside the sliding window (paginated modes)
    if (!isWebtoon) {
      let revokedAny = false;
      for (const [idx, objUrl] of Array.from(blobWindowRef.current.entries())) {
        if (idx < minKeep || idx > maxKeep) {
          URL.revokeObjectURL(objUrl);
          blobWindowRef.current.delete(idx);
          revokedAny = true;
        }
      }
      if (revokedAny) {
        setBlobWindowMap(Object.fromEntries(blobWindowRef.current.entries()));
      }
    }

    // Fetch missing pages inside the window into temporary in-memory blob ObjectURLs
    for (let idx = minKeep; idx <= maxKeep; idx += 1) {
      const remoteUrl = imageUrls[idx];
      if (!remoteUrl || !/^https?:\/\//i.test(remoteUrl)) continue;
      if (blobWindowRef.current.has(idx) || inFlightPagesRef.current.has(idx)) continue;
      if (pageFetchErrors[idx]) continue;

      inFlightPagesRef.current.add(idx);
      const imgReferer =
        sourceReferer ||
        getImageRefererForUrl(remoteUrl, book.sourceId) ||
        (() => {
          try {
            return `${new URL(remoteUrl).origin}/`;
          } catch {
            return undefined;
          }
        })();

      void fetchImageAsBlobUrl(remoteUrl, imgReferer)
        .then((objUrl) => {
          if (cancelled) {
            URL.revokeObjectURL(objUrl);
            return;
          }
          blobWindowRef.current.set(idx, objUrl);
          setBlobWindowMap(Object.fromEntries(blobWindowRef.current.entries()));
        })
        .catch((err) => {
          if (cancelled) return;
          const info: PageFetchErrorInfo =
            err instanceof SourceHttpError
              ? { url: err.url, status: err.status, message: err.message }
              : {
                  url: remoteUrl,
                  message: err instanceof Error ? err.message : 'Failed to fetch image',
                };
          setPageFetchErrors((prev) => ({ ...prev, [idx]: info }));
        })
        .finally(() => {
          inFlightPagesRef.current.delete(idx);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [
    isStreamingRemote,
    imageUrls,
    pageIdx,
    direction,
    sourceReferer,
    book.sourceId,
    retryCounter,
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mark current chapter as finished helper
  const markCurrentChapterFinished = useCallback(() => {
    const activeEntry = streamChapters[activeChapterIdx];
    const totalChs = streamChapters.length;
    const overallPct =
      totalChs > 1
        ? Math.min(100, Math.round(((activeChapterIdx + 1) / totalChs) * 100))
        : 100;
    const chId = activeEntry?.id || `${book.id}-ch-${activeChapterIdx + 1}`;
    const chUrl = activeEntry?.adapterChapter?.url || book.streamUrl || book.sourceUrl;
    onUpdateProgress(book.id, overallPct, {
      chapterId: chId,
      chapterTitle: activeEntry?.title || `Chapter ${activeChapterIdx + 1}`,
      chapterUrl: chUrl,
      progress: 100,
      completed: true,
      currentPage: Math.max(1, imageUrls.length || book.mangaPages?.length || 1),
      totalPages: Math.max(1, imageUrls.length || book.mangaPages?.length || 1),
      updatedAt: Date.now(),
      chapterIndex: activeChapterIdx,
      totalChapters: totalChs || undefined,
    });
  }, [
    streamChapters,
    activeChapterIdx,
    book.id,
    book.streamUrl,
    book.sourceUrl,
    book.mangaPages?.length,
    imageUrls.length,
    onUpdateProgress,
  ]);

  // Switch streamed chapter (Next / Previous / Jump from Contents or Bookmarks)
  const loadStreamChapterAt = async (
    nextIdx: number,
    options?: { markCurrentFinished?: boolean; targetPage?: number | 'last' }
  ) => {
    const target = streamChapters[nextIdx];
    if (!target) return;
    if (options?.markCurrentFinished) {
      markCurrentChapterFinished();
    }
    setLoadingPages(true);
    setPageError(null);
    setPageErrorDebug(null);
    revokeAllWindowBlobs();
    setActiveChapterIdx(nextIdx);
    const resolvedTarget =
      options?.targetPage !== undefined
        ? options.targetPage
        : getSavedPageForChapter(target.id, nextIdx);
    pendingTargetPageRef.current = resolvedTarget;
    setPageIdx(typeof resolvedTarget === 'number' ? resolvedTarget : 0);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    try {
      // Check per-chapter offline CBZ blob in localVault first
      const offlineChapterBlob = await getChapterBlob(book.id, target.id);
      if (offlineChapterBlob) {
        const localUrls = await extractCbzPageUrls(offlineChapterBlob);
        if (localUrls.length > 0) {
          setIsStreamingRemote(false);
          setImageUrls(localUrls);
          return;
        }
      }

      setIsStreamingRemote(true);
      let urls: string[] = [];
      if (target.source === 'mangadex') {
        setSourceReferer('https://mangadex.org/');
        urls = await fetchMangaDexChapterPages(target.mangadexChapterId || target.id);
      } else if (target.source === 'adapter' && target.sourceId && target.adapterChapter) {
        const adapter = getBuiltinAdapter(target.sourceId);
        setSourceReferer(target.adapterChapter.headers?.Referer || adapter?.imageReferer);
        urls = await fetchAdapterStreamPages(target.sourceId, target.adapterChapter);
      } else if (target.source === 'komga') {
        urls = await fetchKomgaBookPages(target.id, target.pagesCount ?? 20);
      } else if (target.source === 'kavita') {
        urls = await fetchKavitaChapterPages(target.id, target.pagesCount ?? 20);
      }
      if (urls.length > 0) {
        setImageUrls(urls);
      } else {
        setPageError(`No pages returned for ${target.title}.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to stream chapter.';
      setPageError(msg);
      if (err instanceof SourceHttpError) {
        setPageErrorDebug({ url: err.url, status: err.status, message: err.message });
      }
    } finally {
      setLoadingPages(false);
    }
  };

  const activeChapterTitle = streamChapters[activeChapterIdx]?.title || book.title;
  const prevChapterEntry = activeChapterIdx > 0 ? streamChapters[activeChapterIdx - 1] : undefined;
  const nextChapterEntry =
    activeChapterIdx < streamChapters.length - 1 ? streamChapters[activeChapterIdx + 1] : undefined;
  const hasPrevChapter = streamChapters.length > 1 && activeChapterIdx > 0;
  const hasNextChapter = streamChapters.length > 1 && activeChapterIdx < streamChapters.length - 1;

  const contentsChapters = useMemo(() => {
    if (streamChapters.length > 0) {
      return streamChapters.map((c, idx) => ({
        id: c.id,
        title: c.title,
        index: idx,
        url: c.adapterChapter?.url,
      }));
    }
    return [
      {
        id: `${book.id}-ch-1`,
        title: book.lastReadChapterTitle || 'Chapter 1',
        index: 0,
        url: book.streamUrl || book.sourceUrl,
      },
    ];
  }, [streamChapters, book.id, book.lastReadChapterTitle, book.streamUrl, book.sourceUrl]);

  const pages = useMemo<RealMangaPage[]>(() => {
    if (imageUrls.length > 0) {
      return imageUrls.map((url, idx) => {
        const isRemoteHttp = isStreamingRemote && /^https?:\/\//i.test(url);
        const resolvedBlob = blobWindowMap[idx];
        const fetchErr = pageFetchErrors[idx];
        return {
          id: `${book.id}-ch-${activeChapterIdx}-p-${idx + 1}`,
          pageNumber: idx + 1,
          chapterTitle: `${activeChapterTitle} · Page ${idx + 1}`,
          sceneType: 'cityscape',
          bubbles: [],
          // Never expose raw remote HTTP URLs directly to <img> for HTML manga sources
          imageUrl: isRemoteHttp ? resolvedBlob : url,
          isLoadingRemote: isRemoteHttp && !resolvedBlob && !fetchErr,
          fetchError: fetchErr,
        };
      });
    }
    return book.mangaPages ?? [];
  }, [
    imageUrls,
    isStreamingRemote,
    blobWindowMap,
    pageFetchErrors,
    book.id,
    activeChapterIdx,
    activeChapterTitle,
    book.mangaPages,
  ]);
  const [spreadHalfStep, setSpreadHalfStep] = useState<'right' | 'left'>('right');
  const [dualSpreadEnabled, setDualSpreadEnabled] = useState(
    () => typeof window !== 'undefined' && window.innerWidth >= 768
  );
  const [isWideViewport, setIsWideViewport] = useState(
    () => typeof window !== 'undefined' && window.innerWidth >= 768
  );
  const [hudVisible, setHudVisible] = useState(true);

  // Display & Zoom states
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [contrastBoost, setContrastBoost] = useState(108);
  const [trimMargins, setTrimMargins] = useState(false);
  const [rotationLock, setRotationLock] = useState<RotationLock>('auto');

  const lastTapRef = useRef<number>(0);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const touchSwipeStartX = useRef<number | null>(null);

  // Apply pending page jump (resume saved page, bookmark jump, or prev-chapter last page) once pages load
  useEffect(() => {
    if (pages.length === 0 || pendingTargetPageRef.current === null) return;
    const rawTarget = pendingTargetPageRef.current;
    pendingTargetPageRef.current = null;
    const resolved =
      rawTarget === 'last'
        ? Math.max(0, pages.length - 1)
        : clampPageInChapter(rawTarget, pages.length);
    setPageIdx(resolved);
    if (direction === 'webtoon') {
      requestAnimationFrame(() => {
        scrollVerticalToPage(resolved, 'auto');
      });
    }
  }, [pages.length, activeChapterIdx, direction, scrollVerticalToPage]);

  // Dynamically track current page in Vertical Continuous Scroll mode via IntersectionObserver
  useEffect(() => {
    if (direction !== 'webtoon' || pages.length === 0) return;
    const root = verticalScrollRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;

    const visibleRatios = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        if (Date.now() < programmaticScrollUntilRef.current) return;
        for (const entry of entries) {
          const idxAttr = (entry.target as HTMLElement).dataset.pageIdx;
          if (idxAttr === undefined) continue;
          const idx = Number(idxAttr);
          if (entry.isIntersecting) {
            visibleRatios.set(idx, entry.intersectionRatio);
          } else {
            visibleRatios.delete(idx);
          }
        }
        let bestIdx = -1;
        let bestRatio = -1;
        for (const [idx, ratio] of visibleRatios.entries()) {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestIdx = idx;
          }
        }
        if (bestIdx >= 0) {
          setPageIdx(bestIdx);
        }
      },
      {
        root,
        threshold: [0.1, 0.25, 0.5, 0.75],
      }
    );

    for (let i = 0; i < pages.length; i += 1) {
      const el = pageElementRefs.current.get(i);
      if (el) observer.observe(el);
    }

    return () => {
      observer.disconnect();
    };
  }, [direction, pages.length, activeChapterIdx]);

  const bookBookmarks = useMemo(
    () => bookmarks.filter((b) => b.bookId === book.id),
    [bookmarks, book.id]
  );

  const isCurrentBookmarked = bookBookmarks.some(
    (b) => b.chapterIndex === activeChapterIdx && b.pageIndex === pageIdx
  );

  const handleToggleCurrentBookmark = () => {
    if (!onToggleBookmark) return;
    onToggleBookmark({
      id: `bm-${book.id}-${activeChapterIdx}-${pageIdx}`,
      bookId: book.id,
      chapterIndex: activeChapterIdx,
      pageIndex: pageIdx,
      label: `${activeChapterTitle} · Page ${pageIdx + 1}`,
      createdAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });
  };

  const handleJumpToBookmark = (bm: BookmarkItem) => {
    setActivePanel(null);
    if (bm.chapterIndex !== activeChapterIdx && streamChapters[bm.chapterIndex]) {
      void loadStreamChapterAt(bm.chapterIndex, { targetPage: bm.pageIndex });
      return;
    }
    const clamped = clampPageInChapter(bm.pageIndex, pages.length);
    setPageIdx(clamped);
    if (direction === 'webtoon') {
      scrollVerticalToPage(clamped, 'smooth');
    }
  };

  // Bottom bar page navigation (strictly scoped to current chapter — never jumps chapters)
  const jumpToPageInCurrentChapter = (targetIdx: number) => {
    const clamped = clampPageInChapter(targetIdx, pages.length);
    setPageIdx(clamped);
    setSpreadHalfStep(direction === 'rtl' ? 'right' : 'left');
    if (direction === 'webtoon') {
      scrollVerticalToPage(clamped, 'smooth');
    } else {
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  };

  useEffect(() => {
    const onResize = () => {
      const wide = window.innerWidth >= 768;
      setIsWideViewport(wide);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Memory Pre-fetching Engine: Pre-loads 3 pages ahead & 1 page behind
  const prefetchedIndices = useMemo(() => {
    const set = new Set<number>();
    for (let offset = -1; offset <= 3; offset++) {
      const idx = pageIdx + offset;
      if (idx >= 0 && idx < pages.length) set.add(idx);
    }
    return set;
  }, [pageIdx, pages.length]);

  const activePage = pages[pageIdx] ?? pages[0];
  const isDualMode =
    direction !== 'webtoon' &&
    dualSpreadEnabled &&
    (rotationLock === 'landscape' || (rotationLock === 'auto' && isWideViewport));

  const nextPageCandidate =
    isDualMode && !activePage?.isDoubleSpread && pageIdx + 1 < pages.length && !pages[pageIdx + 1]?.isDoubleSpread
      ? pages[pageIdx + 1]
      : null;

  const isMobileSplitSpread = !isDualMode && !!activePage?.isDoubleSpread;

  // Report reading progress (overall + per-chapter) back to Library
  useEffect(() => {
    if (pages.length === 0) return;
    const chapterPct = Math.round(((pageIdx + 1) / pages.length) * 100);
    const activeEntry = streamChapters[activeChapterIdx];
    const totalChs = streamChapters.length;
    const overallPct =
      totalChs > 1
        ? Math.min(100, Math.round(((activeChapterIdx + (pageIdx + 1) / pages.length) / totalChs) * 100))
        : chapterPct;
    const chId = activeEntry?.id || `${book.id}-ch-${activeChapterIdx + 1}`;
    const chUrl = activeEntry?.adapterChapter?.url || book.streamUrl || book.sourceUrl;
    onUpdateProgress(book.id, overallPct, {
      chapterId: chId,
      chapterTitle: activeEntry?.title || `Chapter ${activeChapterIdx + 1}`,
      chapterUrl: chUrl,
      progress: chapterPct,
      completed: pageIdx >= pages.length - 1 || chapterPct >= 95,
      currentPage: pageIdx + 1,
      totalPages: pages.length,
      updatedAt: Date.now(),
      chapterIndex: activeChapterIdx,
      totalChapters: totalChs || undefined,
    });
  }, [pageIdx, pages.length, book.id, activeChapterIdx, streamChapters.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const goForward = () => {
    if (isMobileSplitSpread) {
      const firstHalf = direction === 'rtl' ? 'right' : 'left';
      const secondHalf = direction === 'rtl' ? 'left' : 'right';
      if (spreadHalfStep === firstHalf) {
        setSpreadHalfStep(secondHalf);
        return;
      }
    }
    const step = nextPageCandidate ? 2 : 1;
    const nav = resolvePagedNavigation({
      currentPageIndex: pageIdx,
      totalPagesInChapter: pages.length,
      stepDelta: step,
      hasPrevChapter,
      hasNextChapter,
    });
    if (nav.action === 'page') {
      setPageIdx(nav.nextPageIndex);
      setSpreadHalfStep(direction === 'rtl' ? 'right' : 'left');
      setZoom(1);
      setPan({ x: 0, y: 0 });
    } else if (nav.action === 'next-chapter') {
      void loadStreamChapterAt(activeChapterIdx + 1, {
        markCurrentFinished: true,
        targetPage: 0,
      });
    }
  };

  const goBackward = () => {
    if (isMobileSplitSpread) {
      const firstHalf = direction === 'rtl' ? 'right' : 'left';
      const secondHalf = direction === 'rtl' ? 'left' : 'right';
      if (spreadHalfStep === secondHalf) {
        setSpreadHalfStep(firstHalf);
        return;
      }
    }
    const step = isDualMode ? 2 : 1;
    const nav = resolvePagedNavigation({
      currentPageIndex: pageIdx,
      totalPagesInChapter: pages.length,
      stepDelta: -step,
      hasPrevChapter,
      hasNextChapter,
    });
    if (nav.action === 'page') {
      setPageIdx(nav.nextPageIndex);
      setSpreadHalfStep(direction === 'rtl' ? 'right' : 'left');
      setZoom(1);
      setPan({ x: 0, y: 0 });
    } else if (nav.action === 'prev-chapter') {
      void loadStreamChapterAt(activeChapterIdx - 1, {
        targetPage: 'last',
      });
    }
  };

  // Keyboard support respecting RTL/LTR
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activePanel) setActivePanel(null);
        else onClose();
      } else if (e.key === 'ArrowLeft') {
        if (direction === 'webtoon') {
          jumpToPageInCurrentChapter(stepPageInChapter(pageIdx, pages.length, -1));
        } else if (direction === 'rtl') {
          goForward();
        } else {
          goBackward();
        }
      } else if (e.key === 'ArrowRight') {
        if (direction === 'webtoon') {
          jumpToPageInCurrentChapter(stepPageInChapter(pageIdx, pages.length, 1));
        } else if (direction === 'rtl') {
          goBackward();
        } else {
          goForward();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Tap Zones (30% Left / 40% Center / 30% Right) + Double-Tap Panel Zoom
  const handleStageClick = (e: React.MouseEvent<HTMLElement>) => {
    const now = Date.now();
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    const relY = (e.clientY - rect.top) / rect.height;

    if (now - lastTapRef.current < 280) {
      // Double-tap zoom to panel!
      lastTapRef.current = 0;
      if (zoom > 1.05) {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      } else {
        setZoom(2.1);
        setPan({
          x: Math.max(-180, Math.min(180, (0.5 - relX) * rect.width * 0.7)),
          y: Math.max(-200, Math.min(200, (0.5 - relY) * rect.height * 0.7)),
        });
      }
      return;
    }
    lastTapRef.current = now;

    if (zoom > 1.05) return; // Don't flip page while zoomed in
    if (direction === 'webtoon') {
      setHudVisible((v) => !v);
      return;
    }

    if (relX < 0.3) {
      if (direction === 'rtl') goForward();
      else goBackward();
    } else if (relX > 0.7) {
      if (direction === 'rtl') goBackward();
      else goForward();
    } else {
      setHudVisible((v) => !v);
    }
  };

  if (!activePage) {
    return (
      <div className="fixed inset-0 z-50 pt-safe pb-safe bg-[#05060C] text-white flex flex-col items-center justify-center p-6 text-center gap-4">
        <button
          type="button"
          onClick={onClose}
          style={{ top: 'calc(1rem + var(--safe-top))' }}
          className="fixed left-4 min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center hover:bg-white/10 cursor-pointer"
          aria-label="Exit Manga Reader"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <p className="text-base font-bold">{book.title}</p>
        <p className="text-sm text-slate-400 max-w-md">
          {loadingPages
            ? 'Unpacking manga pages...'
            : pageError || 'No readable pages available for this title.'}
        </p>
        {!loadingPages && pageErrorDebug && (
          <details className="w-full max-w-md text-left bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-[11px] font-mono-tech text-slate-400">
            <summary className="cursor-pointer text-slate-300 select-none">
              Debug details
              {pageErrorDebug.status !== undefined ? ` (HTTP ${pageErrorDebug.status})` : ''}
            </summary>
            <div className="mt-1.5 space-y-1 break-all">
              {pageErrorDebug.status !== undefined && (
                <div>Status: HTTP {pageErrorDebug.status}</div>
              )}
              <div>URL: {pageErrorDebug.url}</div>
              <div>Error: {pageErrorDebug.message}</div>
            </div>
          </details>
        )}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-[#05060C] text-white flex flex-col select-none">
      {/* Top Overlay HUD */}
      <header
        className={`fixed top-0 inset-x-0 z-30 pt-safe bg-[#0B0D17]/88 backdrop-blur-md border-b border-[#252B4A] transition-all duration-200 ${
          hudVisible ? 'translate-y-0 opacity-100' : '-translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        <div className="max-w-6xl mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Exit Manga Reader"
              className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center hover:bg-white/10 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <p className="text-sm font-bold truncate">{book.title}</p>
              <p className="text-[11px] font-mono-tech text-[#C084FC] truncate">
                {activeChapterTitle} · {direction === 'webtoon' ? 'Vertical' : direction.toUpperCase()}
                {isMobileSplitSpread
                  ? ` · Spread ${spreadHalfStep === (direction === 'rtl' ? 'right' : 'left') ? '1/2' : '2/2'}`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {/* Contents Dropdown Button */}
            <button
              type="button"
              onClick={() => setActivePanel((p) => (p === 'contents' ? null : 'contents'))}
              aria-label="Contents"
              aria-expanded={activePanel === 'contents'}
              className={`min-h-[38px] px-2.5 rounded-xl flex items-center gap-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                activePanel === 'contents'
                  ? 'bg-cyan-500/20 text-[#00F2FE] border border-cyan-400/40'
                  : 'hover:bg-white/10 text-slate-200'
              }`}
            >
              <List className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Contents</span>
            </button>

            {/* Bookmarks Dropdown Button */}
            <button
              type="button"
              onClick={() => setActivePanel((p) => (p === 'bookmarks' ? null : 'bookmarks'))}
              aria-label="Bookmarks"
              aria-expanded={activePanel === 'bookmarks'}
              className={`min-h-[38px] px-2.5 rounded-xl flex items-center gap-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                activePanel === 'bookmarks'
                  ? 'bg-cyan-500/20 text-[#00F2FE] border border-cyan-400/40'
                  : isCurrentBookmarked
                    ? 'text-[#00F2FE] hover:bg-white/10'
                    : 'hover:bg-white/10 text-slate-200'
              }`}
            >
              <Bookmark className={`w-4 h-4 shrink-0 ${isCurrentBookmarked ? 'fill-[#00F2FE]' : ''}`} />
              <span className="hidden sm:inline">Bookmarks</span>
            </button>

            {/* Settings Popover Button (Zoom + Mode + Display Controls) */}
            <button
              type="button"
              onClick={() => setActivePanel((p) => (p === 'settings' ? null : 'settings'))}
              aria-label="Reader settings"
              aria-expanded={activePanel === 'settings'}
              className={`min-w-[38px] min-h-[38px] px-2.5 rounded-xl flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                activePanel === 'settings'
                  ? 'bg-violet-500/25 text-[#C084FC] border border-violet-400/45'
                  : 'hover:bg-white/10 text-slate-200'
              }`}
            >
              <Settings2 className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Settings</span>
            </button>
          </div>
        </div>
      </header>

      {/* Contents (Chapters) Dropdown Panel */}
      {activePanel === 'contents' && (
        <div
          className="fixed reader-drawer-top inset-x-0 z-40 bg-[#10142A]/96 backdrop-blur-xl border-b border-cyan-500/40 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="max-w-3xl mx-auto p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-white flex items-center gap-2">
                <List className="w-4 h-4 text-[#00F2FE]" />
                <span>Contents ({contentsChapters.length})</span>
              </span>
              <button
                type="button"
                onClick={() => setActivePanel(null)}
                aria-label="Close contents"
                className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-[55dvh] overflow-y-auto divide-y divide-[#1E2440] rounded-xl border border-[#22263F] bg-[#080B19]/80">
              {contentsChapters.map((ch) => {
                const isActive = ch.index === activeChapterIdx;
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
                      setActivePanel(null);
                      if (streamChapters[ch.index] && ch.index !== activeChapterIdx) {
                        void loadStreamChapterAt(ch.index);
                      }
                    }}
                    className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-cyan-500/18 text-[#00F2FE]'
                        : 'hover:bg-white/5 text-slate-200'
                    } ${isFinished && !isActive ? 'opacity-75' : ''}`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      {isFinished ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#00E676] shrink-0" />
                      ) : isInProgress ? (
                        <Clock className="w-3.5 h-3.5 text-[#00F2FE] shrink-0" />
                      ) : (
                        <span className="w-2 h-2 rounded-full bg-slate-600 mx-[3px] shrink-0" />
                      )}
                      <span className={`text-xs sm:text-sm truncate ${isActive ? 'font-bold' : 'font-medium'}`}>
                        {ch.title}
                      </span>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tech shrink-0 ${
                        isActive
                          ? 'bg-cyan-500/25 text-[#00F2FE] font-bold'
                          : isFinished
                            ? 'bg-emerald-500/15 text-[#00E676]'
                            : isInProgress
                              ? 'bg-cyan-500/15 text-[#00F2FE]'
                              : 'bg-[#192040] text-slate-400'
                      }`}
                    >
                      {isActive ? 'Reading' : statusInfo.badgeLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Bookmarks Dropdown Panel */}
      {activePanel === 'bookmarks' && (
        <div
          className="fixed reader-drawer-top inset-x-0 z-40 bg-[#10142A]/96 backdrop-blur-xl border-b border-cyan-500/40 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="max-w-3xl mx-auto p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-white flex items-center gap-2">
                <Bookmark className="w-4 h-4 text-[#00F2FE]" />
                <span>Bookmarks ({bookBookmarks.length})</span>
              </span>
              <div className="flex items-center gap-2">
                {onToggleBookmark && (
                  <button
                    type="button"
                    onClick={handleToggleCurrentBookmark}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                      isCurrentBookmarked
                        ? 'bg-amber-500/20 border border-amber-400/50 text-amber-300'
                        : 'grad-cyan text-slate-950'
                    }`}
                  >
                    <Bookmark className={`w-3.5 h-3.5 ${isCurrentBookmarked ? 'fill-current' : ''}`} />
                    <span>{isCurrentBookmarked ? 'Remove Current' : 'Bookmark Page'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActivePanel(null)}
                  aria-label="Close bookmarks"
                  className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {bookBookmarks.length === 0 ? (
              <p className="text-xs text-slate-400 py-2">
                No bookmarks yet for this title. Tap &ldquo;Bookmark Page&rdquo; to save {activeChapterTitle} · Page {pageIdx + 1}.
              </p>
            ) : (
              <div className="max-h-[50dvh] overflow-y-auto space-y-1.5">
                {bookBookmarks.map((bm) => (
                  <div
                    key={bm.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[#080B19]/85 border border-[#22263F] hover:border-cyan-500/45 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => handleJumpToBookmark(bm)}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <p className="text-xs font-semibold text-white truncate">{bm.label}</p>
                      <p className="text-[10px] font-mono-tech text-slate-400">
                        Ch. {bm.chapterIndex + 1} · Page {bm.pageIndex + 1} · {bm.createdAt}
                      </p>
                    </button>
                    {onToggleBookmark && (
                      <button
                        type="button"
                        onClick={() => onToggleBookmark(bm)}
                        aria-label="Delete bookmark"
                        className="min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center text-rose-400 hover:bg-rose-500/15 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Settings Popover (Reading Mode, Zoom Controls, Rotation Lock, Spread/Trim, Contrast) */}
      {activePanel === 'settings' && (
        <div
          className="fixed reader-drawer-top inset-x-0 z-40 bg-[#10142A]/95 backdrop-blur-xl border-b border-violet-500/45 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="max-w-3xl mx-auto p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-white">
                Reader Settings
              </span>
              <button
                type="button"
                onClick={() => setActivePanel(null)}
                aria-label="Close settings"
                className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {/* Reading Mode */}
              <div className="space-y-1.5">
                <p className="text-xs text-slate-400 font-semibold">Reading Mode</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'webtoon', label: 'Vertical' },
                      { id: 'rtl', label: 'RTL' },
                      { id: 'ltr', label: 'LTR' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setDirection(m.id);
                        setZoom(1);
                        setPan({ x: 0, y: 0 });
                      }}
                      className={`min-h-[36px] rounded-lg text-xs font-semibold border cursor-pointer ${
                        direction === m.id
                          ? 'bg-violet-500/25 border-[#A855F7] text-white'
                          : 'border-[#2D3359] text-slate-400'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Zoom Controls (Nested inside Settings) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400 font-semibold">Zoom</span>
                  <span className="font-mono-tech text-[#00F2FE]">{Math.round(zoom * 100)}%</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.75, +(z - 0.25).toFixed(2)))}
                    aria-label="Zoom out"
                    className="min-h-[36px] rounded-lg text-xs font-semibold border border-[#2D3359] text-slate-200 hover:border-[#00F2FE] flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setZoom(1);
                      setPan({ x: 0, y: 0 });
                    }}
                    aria-label="Reset zoom"
                    className={`min-h-[36px] rounded-lg text-xs font-semibold border cursor-pointer ${
                      zoom === 1
                        ? 'bg-cyan-500/20 border-[#00F2FE] text-[#00F2FE]'
                        : 'border-[#2D3359] text-slate-300 hover:border-[#00F2FE]'
                    }`}
                  >
                    Fit Width
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))}
                    aria-label="Zoom in"
                    className="min-h-[36px] rounded-lg text-xs font-semibold border border-[#2D3359] text-slate-200 hover:border-[#00F2FE] flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Rotation Lock */}
              <div className="space-y-1.5">
                <p className="text-xs text-slate-400 font-semibold flex items-center gap-1">
                  <RotateCw className="w-3.5 h-3.5" /> Rotation Lock
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['auto', 'portrait', 'landscape'] as RotationLock[]).map((rot) => (
                    <button
                      key={rot}
                      type="button"
                      onClick={() => setRotationLock(rot)}
                      className={`min-h-[36px] rounded-lg text-xs font-semibold capitalize border cursor-pointer ${
                        rotationLock === rot
                          ? 'bg-cyan-500/20 border-[#00F2FE] text-[#00F2FE]'
                          : 'border-[#2D3359] text-slate-400'
                      }`}
                    >
                      {rot}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Spread/Trim, Contrast Booster & Pre-fetch Buffer */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-[#22263F] items-center">
              <div className="space-y-1.5">
                <p className="text-xs text-slate-400 font-semibold">Spread &amp; Trim</p>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDualSpreadEnabled((v) => !v)}
                    className={`min-h-[36px] px-2 rounded-lg text-xs font-semibold border flex items-center justify-center gap-1 cursor-pointer ${
                      dualSpreadEnabled
                        ? 'bg-violet-500/25 border-[#A855F7] text-white'
                        : 'border-[#2D3359] text-slate-400'
                    }`}
                  >
                    {dualSpreadEnabled ? <Columns2 className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
                    <span>2-Page</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrimMargins((v) => !v)}
                    className={`min-h-[36px] px-2 rounded-lg text-xs font-semibold border flex items-center justify-center gap-1 cursor-pointer ${
                      trimMargins
                        ? 'bg-cyan-500/20 border-[#00F2FE] text-[#00F2FE]'
                        : 'border-[#2D3359] text-slate-400'
                    }`}
                  >
                    <Crop className="w-3.5 h-3.5" />
                    <span>Trim</span>
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-xs font-mono-tech">
                  <span className="flex items-center gap-1.5 text-slate-300">
                    <Contrast className="w-3.5 h-3.5 text-[#00F2FE]" /> Ink Contrast
                  </span>
                  <span className="text-[#00F2FE]">{contrastBoost}%</span>
                </div>
                <input
                  type="range"
                  min={90}
                  max={145}
                  value={contrastBoost}
                  onChange={(e) => setContrastBoost(Number(e.target.value))}
                  className="w-full nocturne-range"
                />
              </div>

              <div className="text-xs font-mono-tech text-slate-400 flex items-center justify-between bg-[#0B0E1D] px-3 py-2 rounded-xl border border-[#22263F]">
                <span>Pre-Fetch</span>
                <span className="text-[#00E676]">
                  {prefetchedIndices.size} Pages Ready
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Manga Stage (Current Chapter Only) */}
      {direction === 'webtoon' ? (
        /* Continuous Vertical Scroll Mode (Default for Manga/Manhwa/Comics) */
        <main
          ref={verticalScrollRef}
          className="flex-1 overflow-y-auto pt-14 pb-24"
          onClick={() => {
            if (activePanel) setActivePanel(null);
            else setHudVisible((v) => !v);
          }}
        >
          <div
            className="mx-auto space-y-1.5 px-1 sm:px-4 transition-[max-width] duration-150"
            style={{ maxWidth: `${Math.round(672 * zoom)}px` }}
          >
            {pages.map((p, idx) => (
              <div
                key={p.id}
                data-page-idx={idx}
                ref={(el) => {
                  if (el) pageElementRefs.current.set(idx, el);
                  else pageElementRefs.current.delete(idx);
                }}
                className="w-full shadow-2xl"
              >
                <MangaPageCanvas
                  page={p}
                  contrastBoost={contrastBoost}
                  trimMargins={trimMargins}
                  onRetryPage={() => retryRemotePage(idx)}
                />
              </div>
            ))}

            {/* End-of-Chapter Navigation Buttons (Vertical Scroll Mode) */}
            {streamChapters.length > 1 && (
              <div
                className="pt-8 pb-6 px-2 space-y-3"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="rounded-2xl bg-[#0D1124]/90 border border-[#252B4A] p-4 space-y-3 text-center">
                  <p className="text-[11px] font-mono-tech uppercase tracking-wider text-slate-400">
                    End of {activeChapterTitle}
                  </p>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5">
                    {hasPrevChapter && (
                      <button
                        type="button"
                        disabled={loadingPages}
                        onClick={() =>
                          void loadStreamChapterAt(activeChapterIdx - 1, { targetPage: 0 })
                        }
                        className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#161B36] border border-[#2D3359] text-xs font-semibold text-slate-200 hover:border-[#00F2FE] disabled:opacity-40 flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4 shrink-0" />
                        <span className="truncate">
                          Previous: {prevChapterEntry?.title || `Chapter ${activeChapterIdx}`}
                        </span>
                      </button>
                    )}
                    {hasNextChapter && (
                      <button
                        type="button"
                        disabled={loadingPages}
                        onClick={() =>
                          void loadStreamChapterAt(activeChapterIdx + 1, {
                            markCurrentFinished: true,
                            targetPage: 0,
                          })
                        }
                        className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl grad-violet text-white text-xs font-bold shadow-[0_6px_22px_rgba(127,0,255,0.34)] disabled:opacity-40 flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <span className="truncate">
                          Next: {nextChapterEntry?.title || `Chapter ${activeChapterIdx + 2}`}
                        </span>
                        <ChevronRight className="w-4 h-4 shrink-0" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </main>
      ) : (
        /* Paginated RTL / LTR Canvas with Zoom, Pan, Tap-Zones, and Swipe Chapter Boundaries */
        <main
          className="flex-1 overflow-hidden flex items-center justify-center relative cursor-pointer"
          onClick={(e) => {
            if (activePanel) {
              setActivePanel(null);
              return;
            }
            handleStageClick(e);
          }}
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              setZoom((z) => Math.max(1, Math.min(3, +(z - e.deltaY * 0.002).toFixed(2))));
            }
          }}
          onPointerDown={(e) => {
            touchSwipeStartX.current = e.clientX;
            if (zoom > 1.05) {
              dragStartRef.current = {
                x: e.clientX,
                y: e.clientY,
                panX: pan.x,
                panY: pan.y,
              };
            }
          }}
          onPointerMove={(e) => {
            if (dragStartRef.current && zoom > 1.05) {
              const dx = e.clientX - dragStartRef.current.x;
              const dy = e.clientY - dragStartRef.current.y;
              setPan({
                x: Math.max(-260, Math.min(260, dragStartRef.current.panX + dx)),
                y: Math.max(-260, Math.min(260, dragStartRef.current.panY + dy)),
              });
            }
          }}
          onPointerUp={(e) => {
            dragStartRef.current = null;
            if (zoom <= 1.05 && touchSwipeStartX.current !== null) {
              const dx = e.clientX - touchSwipeStartX.current;
              touchSwipeStartX.current = null;
              if (Math.abs(dx) > 55) {
                if (direction === 'rtl') {
                  if (dx > 0) goForward();
                  else goBackward();
                } else {
                  if (dx < 0) goForward();
                  else goBackward();
                }
              }
            }
          }}
        >
          <div
            className="flex items-center justify-center gap-0.5 transition-transform duration-150 ease-out max-w-full max-h-full px-1 sm:px-4"
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            }}
          >
            {isDualMode && nextPageCandidate ? (
              /* Dual-Page Spread on Tablet Landscape (RTL puts page N on right, N+1 on left) */
              <div className="flex items-center justify-center gap-1 max-h-[80dvh]">
                {direction === 'rtl' ? (
                  <>
                    <div className="h-[74dvh] max-w-[46vw]">
                      <MangaPageCanvas
                        page={nextPageCandidate}
                        contrastBoost={contrastBoost}
                        trimMargins={trimMargins}
                        onRetryPage={() => retryRemotePage(pageIdx + 1)}
                      />
                    </div>
                    <div className="h-[74dvh] max-w-[46vw]">
                      <MangaPageCanvas
                        page={activePage}
                        contrastBoost={contrastBoost}
                        trimMargins={trimMargins}
                        onRetryPage={() => retryRemotePage(pageIdx)}
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div className="h-[74dvh] max-w-[46vw]">
                      <MangaPageCanvas
                        page={activePage}
                        contrastBoost={contrastBoost}
                        trimMargins={trimMargins}
                        onRetryPage={() => retryRemotePage(pageIdx)}
                      />
                    </div>
                    <div className="h-[74dvh] max-w-[46vw]">
                      <MangaPageCanvas
                        page={nextPageCandidate}
                        contrastBoost={contrastBoost}
                        trimMargins={trimMargins}
                        onRetryPage={() => retryRemotePage(pageIdx + 1)}
                      />
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div
                className={
                  activePage.isDoubleSpread && !isMobileSplitSpread
                    ? 'w-[94vw] max-w-5xl max-h-[78dvh]'
                    : 'h-[76dvh] sm:h-[80dvh] max-w-[96vw]'
                }
              >
                <MangaPageCanvas
                  page={activePage}
                  contrastBoost={contrastBoost}
                  trimMargins={trimMargins}
                  splitHalf={isMobileSplitSpread ? spreadHalfStep : null}
                  onRetryPage={() => retryRemotePage(pageIdx)}
                />
              </div>
            )}
          </div>

          {/* Subtle Tap Zone Hint when HUD visible */}
          {hudVisible && zoom === 1 && (
            <div className="pointer-events-none fixed inset-x-0 reader-hint-top flex justify-center z-20">
              <div className="px-3 py-1 rounded-full bg-black/65 backdrop-blur-md border border-white/10 text-[10px] font-mono-tech text-slate-300 flex items-center gap-2">
                <Maximize2 className="w-3 h-3 text-[#C084FC]" />
                <span>
                  {direction === 'rtl'
                    ? 'Tap Left: Next · Center: HUD · Right: Prev · Double-Tap: Zoom'
                    : 'Tap Left: Prev · Center: HUD · Right: Next · Double-Tap: Zoom'}
                </span>
              </div>
            </div>
          )}
        </main>
      )}

      {/* Clean Bottom Bar: Page-in-Chapter Counter, Page Scrubber & Page Arrows (No Thumbnail Strip) */}
      <footer
        className={`fixed bottom-0 inset-x-0 z-30 pb-safe bg-[#0B0D17]/92 backdrop-blur-xl border-t border-[#252B4A] transition-all duration-200 ${
          hudVisible ? 'translate-y-0 opacity-100' : 'translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        <div className="max-w-4xl mx-auto px-3 sm:px-5 py-2.5 space-y-1.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pageIdx <= 0}
              onClick={() => jumpToPageInCurrentChapter(stepPageInChapter(pageIdx, pages.length, -1))}
              aria-label="Previous page in chapter"
              title="Previous page"
              className="min-w-[34px] min-h-[34px] rounded-lg bg-[#161B36] border border-[#2D3359] text-slate-200 hover:border-[#00F2FE] disabled:opacity-35 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <input
              type="range"
              min={0}
              max={Math.max(0, pages.length - 1)}
              value={clampPageInChapter(pageIdx, pages.length)}
              onChange={(e) => jumpToPageInCurrentChapter(Number(e.target.value))}
              aria-label="Chapter page scrubber"
              className="flex-1 nocturne-range"
              dir={direction === 'rtl' ? 'rtl' : 'ltr'}
            />

            <button
              type="button"
              disabled={pageIdx >= pages.length - 1}
              onClick={() => jumpToPageInCurrentChapter(stepPageInChapter(pageIdx, pages.length, 1))}
              aria-label="Next page in chapter"
              title="Next page"
              className="min-w-[34px] min-h-[34px] rounded-lg bg-[#161B36] border border-[#2D3359] text-slate-200 hover:border-[#00F2FE] disabled:opacity-35 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono-tech">
            <span className="text-[#00F2FE] font-semibold">
              {formatChapterPageCounter(pageIdx, pages.length)}
            </span>
            <span className="text-slate-400 truncate max-w-[60%] text-right">
              {activeChapterTitle}
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
};
