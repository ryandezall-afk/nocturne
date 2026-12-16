import type { ChapterProgressEntry, LibraryBook } from '../types/nocturne';

export interface AudioChapterSegment {
  id: string;
  index: number; // 0-based
  chapterNumber: number; // 1-based
  title: string;
  start: number; // seconds (0 for multi-track individual files, or offset for single-file M4B)
  end: number; // seconds (duration for multi-track, or end timestamp for single-file M4B)
  duration: number; // seconds
  streamUrl?: string;
}

export interface ChapterPlaybackMetrics {
  mode: 'multi-track' | 'single-file';
  chapterIndex: number; // 0-based
  chapterNumber: number; // 1-based
  totalChapters: number;
  chapterTitle: string;
  chapterStart: number; // raw offset in audio element (0 for multi-track)
  chapterEnd: number; // raw end in audio element
  chapterDuration: number; // seconds
  chapterElapsed: number; // seconds (0 -> chapterDuration)
  chapterRemaining: number; // seconds (chapterDuration -> 0)
  chapterProgressPct: number; // 0 -> 100
  bookElapsed: number; // seconds across whole book
  bookDuration: number; // seconds across whole book
  bookProgressPct: number; // 0 -> 100
}

export interface ChapterTransitionResult {
  didTransition: boolean;
  reachedBookEnd: boolean;
  pausedForSleepTimer: boolean;
  updatedBook: LibraryBook;
  nextStreamUrl?: string;
  nextRawAudioTime?: number;
}

/**
 * Formats seconds into mm:ss or h:mm:ss (Audible-style timer).
 */
export function formatAudioTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Returns true if the audiobook is composed of separate per-chapter audio files/streams
 * (e.g. LibriVox RSS MP3 tracks or Internet Archive multi-file tracks).
 */
export function isMultiTrackAudiobook(
  book: Pick<LibraryBook, 'audioChapters'>
): boolean {
  const chapters = book.audioChapters;
  if (!chapters || chapters.length === 0) return false;
  const withUrl = chapters.filter((c) => Boolean(c.streamUrl));
  if (withUrl.length === 0) return false;
  if (withUrl.length > 1) return true;
  // Single chapter with streamUrl: treat as multi-track if start is 0
  return (withUrl[0].start ?? 0) === 0;
}

/**
 * Normalizes a book's chapters into consistent AudioChapterSegment objects.
 */
export function getAudioChapters(
  book: Pick<LibraryBook, 'id' | 'title' | 'audioChapters' | 'durationSeconds'>,
  liveAudioDurationSec?: number
): AudioChapterSegment[] {
  const rawChapters = book.audioChapters;
  const fallbackTotal = Math.max(
    1,
    Math.floor(
      (liveAudioDurationSec && Number.isFinite(liveAudioDurationSec) && liveAudioDurationSec > 0
        ? liveAudioDurationSec
        : book.durationSeconds) ?? 0
    ) || 3600
  );

  if (!rawChapters || rawChapters.length === 0) {
    return [
      {
        id: `${book.id}-ch-1`,
        index: 0,
        chapterNumber: 1,
        title: book.title || 'Chapter 1',
        start: 0,
        end: fallbackTotal,
        duration: fallbackTotal,
      },
    ];
  }

  const multiTrack = isMultiTrackAudiobook(book);

  return rawChapters.map((ch, idx) => {
    const start = multiTrack ? 0 : Math.max(0, Math.floor(ch.start || 0));
    const nextRaw = rawChapters[idx + 1];
    let end: number;
    if (multiTrack) {
      const explicitDur = ch.end > ch.start ? ch.end - ch.start : ch.end;
      end = Math.max(1, Math.floor(explicitDur || 0));
    } else if (ch.end && ch.end > start) {
      end = Math.floor(ch.end);
    } else if (nextRaw && nextRaw.start > start) {
      end = Math.floor(nextRaw.start);
    } else {
      end = Math.max(start + 1, fallbackTotal);
    }
    const duration = Math.max(1, end - start);
    return {
      id: ch.id || `${book.id}-ch-${idx + 1}`,
      index: idx,
      chapterNumber: idx + 1,
      title: ch.title || `Chapter ${idx + 1}`,
      start,
      end,
      duration,
      streamUrl: ch.streamUrl,
    };
  });
}

/**
 * Computes Audible-style chapter-scoped playback metrics for both multi-track MP3
 * audiobooks and single-file timestamped M4B audiobooks.
 */
export function computeChapterPlaybackMetrics(
  book: Pick<
    LibraryBook,
    'id' | 'title' | 'audioChapters' | 'currentChapter' | 'currentSeconds' | 'durationSeconds'
  >,
  liveAudioDurationSec?: number
): ChapterPlaybackMetrics {
  const multiTrack = isMultiTrackAudiobook(book);
  const segments = getAudioChapters(book, liveAudioDurationSec);
  const totalChapters = segments.length;
  const rawSeconds = Math.max(0, book.currentSeconds ?? 0);

  let chapterIndex = Math.max(0, Math.min(totalChapters - 1, (book.currentChapter ?? 1) - 1));

  // For single-file timestamped M4B, if rawSeconds clearly falls in another chapter, sync chapterIndex
  if (!multiTrack && totalChapters > 1) {
    const currentSeg = segments[chapterIndex];
    if (rawSeconds < currentSeg.start || rawSeconds >= currentSeg.end) {
      const matched = segments.findIndex(
        (seg, idx) =>
          rawSeconds >= seg.start &&
          (rawSeconds < seg.end || idx === totalChapters - 1)
      );
      if (matched !== -1) {
        chapterIndex = matched;
      }
    }
  }

  const active = segments[chapterIndex];

  let chapterStart: number;
  let chapterDuration: number;
  let chapterEnd: number;
  let chapterElapsed: number;

  if (multiTrack) {
    const liveDur =
      liveAudioDurationSec && Number.isFinite(liveAudioDurationSec) && liveAudioDurationSec > 0
        ? Math.floor(liveAudioDurationSec)
        : 0;
    chapterStart = 0;
    chapterDuration = Math.max(1, liveDur || active.duration || 600);
    chapterEnd = chapterDuration;
    chapterElapsed = Math.max(0, Math.min(chapterDuration, rawSeconds));
  } else {
    chapterStart = active.start;
    chapterDuration = Math.max(1, active.duration);
    chapterEnd = active.end;
    chapterElapsed = Math.max(0, Math.min(chapterDuration, rawSeconds - chapterStart));
  }

  const chapterRemaining = Math.max(0, chapterDuration - chapterElapsed);
  const chapterProgressPct = Math.min(
    100,
    Math.max(0, Math.round((chapterElapsed / chapterDuration) * 100))
  );

  // Overall book progress
  let bookElapsed: number;
  let bookDuration: number;
  let bookProgressPct: number;

  if (multiTrack) {
    const hasExplicitDurations = segments.every((s) => s.duration > 1);
    if (hasExplicitDurations) {
      bookDuration = segments.reduce(
        (sum, seg, idx) => sum + (idx === chapterIndex ? chapterDuration : seg.duration),
        0
      );
      const priorDuration = segments
        .slice(0, chapterIndex)
        .reduce((sum, seg) => sum + seg.duration, 0);
      bookElapsed = Math.min(bookDuration, priorDuration + chapterElapsed);
      bookProgressPct = Math.min(
        100,
        Math.max(0, Math.round((bookElapsed / Math.max(1, bookDuration)) * 100))
      );
    } else {
      bookDuration = book.durationSeconds || chapterDuration * totalChapters;
      const fractional = (chapterIndex + chapterElapsed / chapterDuration) / totalChapters;
      bookElapsed = Math.round(fractional * bookDuration);
      bookProgressPct = Math.min(100, Math.max(0, Math.round(fractional * 100)));
    }
  } else {
    const lastSegEnd = segments[segments.length - 1]?.end ?? 0;
    bookDuration = Math.max(
      1,
      (liveAudioDurationSec && Number.isFinite(liveAudioDurationSec) && liveAudioDurationSec > 0
        ? Math.floor(liveAudioDurationSec)
        : 0) ||
        book.durationSeconds ||
        lastSegEnd
    );
    bookElapsed = Math.min(bookDuration, rawSeconds);
    bookProgressPct = Math.min(
      100,
      Math.max(0, Math.round((bookElapsed / bookDuration) * 100))
    );
  }

  return {
    mode: multiTrack ? 'multi-track' : 'single-file',
    chapterIndex,
    chapterNumber: chapterIndex + 1,
    totalChapters,
    chapterTitle: active.title,
    chapterStart,
    chapterEnd,
    chapterDuration,
    chapterElapsed,
    chapterRemaining,
    chapterProgressPct,
    bookElapsed,
    bookDuration,
    bookProgressPct,
  };
}

/**
 * Maps a chapter-scoped scrubber value (0 -> chapterDuration) to the raw `<audio>`
 * `currentTime` in seconds.
 */
export function mapChapterScrubberToRawSeconds(
  metrics: Pick<ChapterPlaybackMetrics, 'mode' | 'chapterStart' | 'chapterDuration'>,
  chapterTargetSeconds: number
): number {
  const clamped = Math.max(0, Math.min(metrics.chapterDuration, chapterTargetSeconds));
  if (metrics.mode === 'multi-track') {
    return clamped;
  }
  return metrics.chapterStart + clamped;
}

/**
 * Marks a chapter as finished or updates its in-progress status in `book.chapterProgress`.
 */
export function updateAudioChapterProgressMap(
  existing: Record<string, ChapterProgressEntry> | undefined,
  segment: AudioChapterSegment,
  progressPct: number,
  completed: boolean
): Record<string, ChapterProgressEntry> {
  const prev = existing?.[segment.id];
  const clamped = completed ? 100 : Math.max(0, Math.min(100, Math.round(progressPct)));
  return {
    ...(existing ?? {}),
    [segment.id]: {
      chapterId: segment.id,
      chapterTitle: segment.title,
      chapterUrl: segment.streamUrl,
      progress: completed ? 100 : Math.max(prev?.progress ?? 0, clamped),
      completed: Boolean(prev?.completed || completed),
      updatedAt: Date.now(),
    },
  };
}

/**
 * Handles Audible-style automatic chapter transition when either:
 * - A multi-track `<audio>` element fires `ended`, OR
 * - A single-file M4B `<audio>` element crosses `chapterEnd` during `timeupdate`.
 *
 * Marks the finished chapter as completed, advances to the next chapter (resetting
 * chapter elapsed time to `0:00`), or pauses cleanly at the boundary when
 * `sleepTimerEndOfChapter` is enabled.
 */
export function advanceAudioChapterTransition(
  book: LibraryBook,
  options: {
    sleepTimerEndOfChapter?: boolean;
    liveAudioDurationSec?: number;
  } = {}
): ChapterTransitionResult {
  const multiTrack = isMultiTrackAudiobook(book);
  const segments = getAudioChapters(book, options.liveAudioDurationSec);
  const currentIdx = Math.max(0, Math.min(segments.length - 1, (book.currentChapter ?? 1) - 1));
  const finishedSeg = segments[currentIdx];
  const nextChapterProgress = updateAudioChapterProgressMap(
    book.chapterProgress,
    finishedSeg,
    100,
    true
  );

  const hasNext = currentIdx + 1 < segments.length;

  if (!hasNext) {
    return {
      didTransition: true,
      reachedBookEnd: true,
      pausedForSleepTimer: Boolean(options.sleepTimerEndOfChapter),
      updatedBook: {
        ...book,
        currentChapter: segments.length,
        currentSeconds: multiTrack ? finishedSeg.duration : finishedSeg.end,
        progress: 100,
        statusLabel: '100% DONE',
        chapterProgress: nextChapterProgress,
        lastReadChapterId: finishedSeg.id,
        lastReadChapterTitle: finishedSeg.title,
        lastOpenedAt: Date.now(),
      },
    };
  }

  const nextSeg = segments[currentIdx + 1];
  const nextRawTime = multiTrack ? 0 : nextSeg.start;
  const nextBook: LibraryBook = {
    ...book,
    currentChapter: nextSeg.chapterNumber,
    currentSeconds: nextRawTime,
    streamUrl: multiTrack && nextSeg.streamUrl ? nextSeg.streamUrl : book.streamUrl,
    chapterProgress: nextChapterProgress,
    lastReadChapterId: nextSeg.id,
    lastReadChapterTitle: nextSeg.title,
    lastOpenedAt: Date.now(),
  };

  const nextMetrics = computeChapterPlaybackMetrics(nextBook, options.liveAudioDurationSec);
  nextBook.progress = nextMetrics.bookProgressPct;
  nextBook.statusLabel =
    nextMetrics.bookProgressPct >= 100 ? '100% DONE' : `${nextMetrics.bookProgressPct}% LISTENED`;

  return {
    didTransition: true,
    reachedBookEnd: false,
    pausedForSleepTimer: Boolean(options.sleepTimerEndOfChapter),
    updatedBook: nextBook,
    nextStreamUrl: multiTrack ? nextSeg.streamUrl : undefined,
    nextRawAudioTime: nextRawTime,
  };
}

/**
 * Checks whether a single-file timestamped M4B has crossed the current chapter's end
 * boundary during `timeupdate`.
 */
export function hasCrossedSingleFileChapterBoundary(
  book: LibraryBook,
  rawCurrentTimeSec: number,
  liveAudioDurationSec?: number
): boolean {
  if (isMultiTrackAudiobook(book)) return false;
  const segments = getAudioChapters(book, liveAudioDurationSec);
  if (segments.length <= 1) return false;
  const currentIdx = Math.max(0, Math.min(segments.length - 1, (book.currentChapter ?? 1) - 1));
  if (currentIdx >= segments.length - 1) return false;
  const active = segments[currentIdx];
  return rawCurrentTimeSec >= active.end - 0.25;
}
