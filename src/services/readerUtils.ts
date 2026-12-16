import type { ChapterProgressEntry, LibraryBook } from '../types/nocturne';

export type MangaReadingMode = 'webtoon' | 'rtl' | 'ltr';
export type EpubReadingMode = 'paginated' | 'scroll';
export type ChapterReadState = 'finished' | 'in-progress' | 'unread';

export interface ChapterStatusInfo {
  status: ChapterReadState;
  progress: number;
  currentPage?: number;
  totalPages?: number;
  badgeLabel: string;
  detailLabel?: string;
}

/**
 * Returns true if the user has started reading the title (any saved progress,
 * chapter, or page beyond the initial unread state).
 */
export function hasStartedReading(
  book: Pick<
    LibraryBook,
    'progress' | 'lastReadChapterId' | 'currentChapter' | 'chapterProgress'
  >
): boolean {
  if ((book.progress ?? 0) > 0) return true;
  if (book.lastReadChapterId) return true;
  if ((book.currentChapter ?? 1) > 1) return true;
  if (book.chapterProgress) {
    for (const entry of Object.values(book.chapterProgress)) {
      if (
        entry.completed ||
        entry.progress > 0 ||
        (entry.currentPage !== undefined && entry.currentPage > 1)
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Primary read action label in Library detail header:
 * - "Start Reading" when unread (progress === 0 & no saved chapter/page)
 * - "Continue Reading" when started (progress > 0 or has saved chapter/page)
 */
export function getLibraryReadButtonLabel(
  book: Pick<
    LibraryBook,
    'progress' | 'lastReadChapterId' | 'currentChapter' | 'chapterProgress'
  >
): 'Start Reading' | 'Continue Reading' {
  return hasStartedReading(book) ? 'Continue Reading' : 'Start Reading';
}

/**
 * Computes normalized chapter reading status for display in Library detail and
 * Reader Contents dropdowns.
 */
export function getChapterReadStatus(
  entry?: Pick<ChapterProgressEntry, 'progress' | 'completed' | 'currentPage' | 'totalPages'>
): ChapterStatusInfo {
  if (!entry) {
    return {
      status: 'unread',
      progress: 0,
      badgeLabel: 'Unread',
    };
  }

  const clampedProgress = Math.max(0, Math.min(100, Math.round(entry.progress || 0)));

  if (entry.completed || clampedProgress >= 100) {
    return {
      status: 'finished',
      progress: 100,
      currentPage: entry.currentPage,
      totalPages: entry.totalPages,
      badgeLabel: 'Finished',
    };
  }

  if (clampedProgress > 0 || (entry.currentPage !== undefined && entry.currentPage > 1)) {
    const hasPages =
      entry.currentPage !== undefined &&
      entry.totalPages !== undefined &&
      entry.totalPages > 0;
    const detailLabel = hasPages
      ? `In Progress • Page ${entry.currentPage} of ${entry.totalPages}`
      : `In Progress • ${clampedProgress}%`;
    return {
      status: 'in-progress',
      progress: clampedProgress,
      currentPage: entry.currentPage,
      totalPages: entry.totalPages,
      badgeLabel: hasPages
        ? `${clampedProgress > 0 ? `${clampedProgress}%` : `Pg ${entry.currentPage}/${entry.totalPages}`}`
        : `${clampedProgress}%`,
      detailLabel,
    };
  }

  return {
    status: 'unread',
    progress: 0,
    badgeLabel: 'Unread',
  };
}

/**
 * Automatic default reading mode for Manga / Manhwa / Comics / Webtoons:
 * Always defaults to Vertical Continuous Scroll ('webtoon').
 */
export function getDefaultMangaReadingMode(
  _book?: Pick<LibraryBook, 'kind' | 'format'>
): MangaReadingMode {
  return 'webtoon';
}

/**
 * Automatic default reading mode for Books / EPUBs / Light Novels:
 * Always defaults to Standard English LTR Horizontal Paginated ('paginated').
 */
export function getDefaultEpubReadingMode(
  _book?: Pick<LibraryBook, 'kind' | 'format'>
): EpubReadingMode {
  return 'paginated';
}

/**
 * Clamps a 0-based page index strictly within the current chapter's pages.
 */
export function clampPageInChapter(pageIndex: number, totalPagesInChapter: number): number {
  const safeTotal = Math.max(1, Math.floor(totalPagesInChapter));
  const safeIdx = Number.isFinite(pageIndex) ? Math.floor(pageIndex) : 0;
  return Math.max(0, Math.min(safeTotal - 1, safeIdx));
}

/**
 * Steps a 0-based page index by `delta` (+1 or -1) strictly within the current chapter.
 * Never crosses into another chapter — used by the bottom bar slider & prev/next page arrows.
 */
export function stepPageInChapter(
  currentPageIndex: number,
  totalPagesInChapter: number,
  delta: number
): number {
  return clampPageInChapter(currentPageIndex + delta, totalPagesInChapter);
}

/**
 * Formats the bottom-bar page counter strictly scoped to the current chapter.
 */
export function formatChapterPageCounter(
  currentPageIndex: number,
  totalPagesInChapter: number
): string {
  const safeTotal = Math.max(1, Math.floor(totalPagesInChapter));
  const safeCurrent = clampPageInChapter(currentPageIndex, safeTotal) + 1;
  return `Page ${safeCurrent} of ${safeTotal}`;
}

/**
 * Computes the number of horizontal pages for a CSS multi-column reflowable EPUB chapter.
 */
export function computeMultiColumnPageCount(
  scrollWidth: number,
  viewportWidth: number,
  columnGap: number
): number {
  if (!Number.isFinite(scrollWidth) || !Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return 1;
  }
  const stride = viewportWidth + Math.max(0, columnGap);
  if (stride <= 0) return 1;
  return Math.max(1, Math.round((scrollWidth + Math.max(0, columnGap)) / stride));
}

/**
 * Determines swipe boundary behavior for horizontal LTR/RTL paged reading:
 * - Returns `{ action: 'page', nextPageIndex }` when moving inside the current chapter
 * - Returns `{ action: 'next-chapter' }` when swiping forward past the last page
 * - Returns `{ action: 'prev-chapter' }` when swiping backward past Page 1
 * - Returns `{ action: 'none' }` when at the boundary with no adjacent chapter
 */
export function resolvePagedNavigation(params: {
  currentPageIndex: number;
  totalPagesInChapter: number;
  stepDelta: number; // +1 forward, -1 backward
  hasPrevChapter: boolean;
  hasNextChapter: boolean;
}):
  | { action: 'page'; nextPageIndex: number }
  | { action: 'next-chapter' }
  | { action: 'prev-chapter' }
  | { action: 'none' } {
  const safeTotal = Math.max(1, Math.floor(params.totalPagesInChapter));
  const cur = clampPageInChapter(params.currentPageIndex, safeTotal);

  if (params.stepDelta > 0) {
    if (cur < safeTotal - 1) {
      return { action: 'page', nextPageIndex: Math.min(safeTotal - 1, cur + params.stepDelta) };
    }
    return params.hasNextChapter ? { action: 'next-chapter' } : { action: 'none' };
  }

  if (params.stepDelta < 0) {
    if (cur > 0) {
      return { action: 'page', nextPageIndex: Math.max(0, cur + params.stepDelta) };
    }
    return params.hasPrevChapter ? { action: 'prev-chapter' } : { action: 'none' };
  }

  return { action: 'none' };
}
