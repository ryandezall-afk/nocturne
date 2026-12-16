import type { CoverTheme, FileFormat, LibraryBook } from '../types/nocturne';

export const USAGE_STATS_STORAGE_KEY = 'nocturne_usage_stats_v1';

export type StatsFormatCategory = 'book' | 'manga' | 'light-novel' | 'audiobook';

export interface DailyUsageRecord {
  listeningSeconds: number;
  readingSeconds: number;
  pagesRead: number;
  chaptersFinished: number;
}

export interface TitleUsageRecord {
  bookId: string;
  title: string;
  author: string;
  formatCategory: StatsFormatCategory;
  format: FileFormat;
  coverTheme: CoverTheme;
  coverImageUrl?: string;
  listeningSeconds: number;
  readingSeconds: number;
  pagesRead: number;
  chaptersFinished: number;
  lastActiveAt: number;
  completedAt?: number;
}

export interface UsageStatsStore {
  version: 1;
  daily: Record<string, DailyUsageRecord>;
  titles: Record<string, TitleUsageRecord>;
}

export interface FormatBreakdownEntry {
  category: StatsFormatCategory;
  label: string;
  totalTitles: number;
  inProgressCount: number;
  completedCount: number;
  chaptersFinished: number;
  timeSeconds: number;
  pagesRead: number;
  avgDailyMinutes: number;
}

export interface RecentTitleStat {
  bookId: string;
  title: string;
  author: string;
  formatCategory: StatsFormatCategory;
  format: FileFormat;
  coverTheme: CoverTheme;
  coverImageUrl?: string;
  progress: number;
  isCompleted: boolean;
  completedAt?: number;
  lastActiveAt: number;
  timeSeconds: number;
  pagesRead: number;
  chaptersFinished: number;
  inLibrary: boolean;
}

export interface DayActivityPoint {
  dateKey: string;
  label: string;
  minutes: number;
  active: boolean;
}

export interface StatsDashboardSnapshot {
  totalListeningSeconds: number;
  totalReadingSeconds: number;
  totalPagesRead: number;
  totalChaptersFinished: number;
  booksAndMangaCompleted: number;
  audiobooksCompleted: number;
  currentStreakDays: number;
  longestStreakDays: number;
  activeDaysCount: number;
  last7Days: DayActivityPoint[];
  formatBreakdown: FormatBreakdownEntry[];
  recentTitles: RecentTitleStat[];
}

const LIGHT_NOVEL_SOURCE_IDS = new Set([
  'syosetu',
  'readnovelfull',
  'tapas-novels',
  'novelupdates',
  'royalroad',
]);

export function createEmptyUsageStats(): UsageStatsStore {
  return {
    version: 1,
    daily: {},
    titles: {},
  };
}

export function toLocalDateKey(date: Date | number = Date.now()): string {
  const d = typeof date === 'number' ? new Date(date) : date;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const dt = parseDateKey(dateKey);
  dt.setDate(dt.getDate() + deltaDays);
  return toLocalDateKey(dt);
}

export function classifyBookFormat(book: LibraryBook): StatsFormatCategory {
  if (book.kind === 'audiobook' || book.format === 'M4B' || book.format === 'MP3') {
    return 'audiobook';
  }
  if (book.kind === 'manga' || book.format === 'CBZ' || book.format === 'CBR') {
    return 'manga';
  }
  const srcId = (book.sourceId || '').toLowerCase();
  const srcUrl = (book.sourceUrl || book.lastReadChapterUrl || '').toLowerCase();
  const titleAndSynopsis = `${book.title} ${book.synopsis || ''}`.toLowerCase();
  if (
    LIGHT_NOVEL_SOURCE_IDS.has(srcId) ||
    srcUrl.includes('syosetu') ||
    srcUrl.includes('readnovelfull') ||
    srcUrl.includes('light-novel') ||
    /\blight novel\b|\bweb novel\b|\bvol\.\s*\d+\b/i.test(titleAndSynopsis)
  ) {
    return 'light-novel';
  }
  return 'book';
}

export function loadUsageStats(storage?: Pick<Storage, 'getItem'> | null): UsageStatsStore {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!target) return createEmptyUsageStats();
  try {
    const raw = target.getItem(USAGE_STATS_STORAGE_KEY);
    if (!raw) return createEmptyUsageStats();
    const parsed = JSON.parse(raw) as Partial<UsageStatsStore>;
    return {
      version: 1,
      daily: parsed.daily && typeof parsed.daily === 'object' ? parsed.daily : {},
      titles: parsed.titles && typeof parsed.titles === 'object' ? parsed.titles : {},
    };
  } catch {
    return createEmptyUsageStats();
  }
}

export function saveUsageStats(
  store: UsageStatsStore,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!target) return;
  try {
    target.setItem(USAGE_STATS_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function getOrInitDaily(
  daily: Record<string, DailyUsageRecord>,
  dateKey: string
): DailyUsageRecord {
  const existing = daily[dateKey];
  if (existing) return existing;
  return {
    listeningSeconds: 0,
    readingSeconds: 0,
    pagesRead: 0,
    chaptersFinished: 0,
  };
}

function getOrInitTitle(
  titles: Record<string, TitleUsageRecord>,
  book: LibraryBook,
  now: number
): TitleUsageRecord {
  const existing = titles[book.id];
  const formatCategory = classifyBookFormat(book);
  if (existing) {
    return {
      ...existing,
      title: book.title || existing.title,
      author: book.author || existing.author,
      formatCategory,
      format: book.format || existing.format,
      coverTheme: book.coverTheme || existing.coverTheme,
      coverImageUrl: book.coverImageUrl || existing.coverImageUrl,
    };
  }
  return {
    bookId: book.id,
    title: book.title,
    author: book.author,
    formatCategory,
    format: book.format,
    coverTheme: book.coverTheme,
    coverImageUrl: book.coverImageUrl,
    listeningSeconds: 0,
    readingSeconds: 0,
    pagesRead: 0,
    chaptersFinished: 0,
    lastActiveAt: now,
    completedAt: book.progress >= 100 ? book.lastOpenedAt || now : undefined,
  };
}

export function recordListeningActivity(
  store: UsageStatsStore,
  book: LibraryBook,
  deltaSeconds: number,
  options?: {
    chapterCompleted?: boolean;
    bookCompleted?: boolean;
    now?: number;
  }
): UsageStatsStore {
  const clampedSec = Math.max(0, Math.min(3600, Math.round(deltaSeconds)));
  const chaptersDelta = options?.chapterCompleted ? 1 : 0;
  if (clampedSec === 0 && chaptersDelta === 0 && !options?.bookCompleted) {
    return store;
  }

  const now = options?.now ?? Date.now();
  const dateKey = toLocalDateKey(now);
  const prevDay = getOrInitDaily(store.daily, dateKey);
  const prevTitle = getOrInitTitle(store.titles, book, now);

  return {
    version: 1,
    daily: {
      ...store.daily,
      [dateKey]: {
        ...prevDay,
        listeningSeconds: prevDay.listeningSeconds + clampedSec,
        chaptersFinished: prevDay.chaptersFinished + chaptersDelta,
      },
    },
    titles: {
      ...store.titles,
      [book.id]: {
        ...prevTitle,
        listeningSeconds: prevTitle.listeningSeconds + clampedSec,
        chaptersFinished: prevTitle.chaptersFinished + chaptersDelta,
        lastActiveAt: now,
        completedAt: options?.bookCompleted
          ? prevTitle.completedAt ?? now
          : prevTitle.completedAt,
      },
    },
  };
}

export function recordReadingActivity(
  store: UsageStatsStore,
  book: LibraryBook,
  options: {
    secondsDelta?: number;
    pagesTurned?: number;
    chapterCompleted?: boolean;
    bookCompleted?: boolean;
    now?: number;
  }
): UsageStatsStore {
  const clampedSec = Math.max(0, Math.min(3600, Math.round(options.secondsDelta ?? 0)));
  const clampedPages = Math.max(0, Math.min(500, Math.round(options.pagesTurned ?? 0)));
  const chaptersDelta = options.chapterCompleted ? 1 : 0;

  if (
    clampedSec === 0 &&
    clampedPages === 0 &&
    chaptersDelta === 0 &&
    !options.bookCompleted
  ) {
    return store;
  }

  const now = options.now ?? Date.now();
  const dateKey = toLocalDateKey(now);
  const prevDay = getOrInitDaily(store.daily, dateKey);
  const prevTitle = getOrInitTitle(store.titles, book, now);

  return {
    version: 1,
    daily: {
      ...store.daily,
      [dateKey]: {
        ...prevDay,
        readingSeconds: prevDay.readingSeconds + clampedSec,
        pagesRead: prevDay.pagesRead + clampedPages,
        chaptersFinished: prevDay.chaptersFinished + chaptersDelta,
      },
    },
    titles: {
      ...store.titles,
      [book.id]: {
        ...prevTitle,
        readingSeconds: prevTitle.readingSeconds + clampedSec,
        pagesRead: prevTitle.pagesRead + clampedPages,
        chaptersFinished: prevTitle.chaptersFinished + chaptersDelta,
        lastActiveAt: now,
        completedAt: options.bookCompleted
          ? prevTitle.completedAt ?? now
          : prevTitle.completedAt,
      },
    },
  };
}

export function recordBookCompletion(
  store: UsageStatsStore,
  book: LibraryBook,
  completed: boolean,
  now = Date.now()
): UsageStatsStore {
  const prevTitle = getOrInitTitle(store.titles, book, now);
  return {
    ...store,
    titles: {
      ...store.titles,
      [book.id]: {
        ...prevTitle,
        lastActiveAt: now,
        completedAt: completed ? prevTitle.completedAt ?? now : undefined,
      },
    },
  };
}

export function isDayActive(record?: DailyUsageRecord): boolean {
  if (!record) return false;
  return (
    record.listeningSeconds >= 30 ||
    record.readingSeconds >= 30 ||
    record.pagesRead > 0 ||
    record.chaptersFinished > 0
  );
}

export function calculateDailyStreak(
  daily: Record<string, DailyUsageRecord>,
  todayDateKey = toLocalDateKey()
): { currentStreak: number; longestStreak: number; activeDaysCount: number } {
  const activeDates = Object.entries(daily)
    .filter(([, rec]) => isDayActive(rec))
    .map(([key]) => key)
    .sort();

  const activeSet = new Set(activeDates);

  // Current streak: count backwards from today, or from yesterday if user hasn't read yet today
  let currentStreak = 0;
  let cursor = activeSet.has(todayDateKey)
    ? todayDateKey
    : activeSet.has(shiftDateKey(todayDateKey, -1))
    ? shiftDateKey(todayDateKey, -1)
    : null;

  while (cursor && activeSet.has(cursor)) {
    currentStreak += 1;
    cursor = shiftDateKey(cursor, -1);
  }

  // Longest streak across all recorded active days
  let longestStreak = 0;
  let run = 0;
  let prevKey: string | null = null;
  for (const key of activeDates) {
    if (prevKey && shiftDateKey(prevKey, 1) === key) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longestStreak) longestStreak = run;
    prevKey = key;
  }

  return {
    currentStreak,
    longestStreak,
    activeDaysCount: activeDates.length,
  };
}

function countCompletedChaptersFromBook(book: LibraryBook): number {
  if (book.chapterProgress) {
    const completed = Object.values(book.chapterProgress).filter((c) => c.completed).length;
    if (completed > 0) return completed;
  }
  if (book.kind === 'audiobook') {
    if (book.progress >= 100 && book.totalChapters) return book.totalChapters;
    if (book.currentChapter && book.currentChapter > 1) return book.currentChapter - 1;
  }
  return 0;
}

const FORMAT_LABELS: Record<StatsFormatCategory, string> = {
  book: 'Books',
  manga: 'Manga',
  'light-novel': 'Light Novels',
  audiobook: 'Audiobooks',
};

const FORMAT_ORDER: StatsFormatCategory[] = ['book', 'manga', 'light-novel', 'audiobook'];

export function computeStatsSnapshot(
  store: UsageStatsStore,
  books: LibraryBook[],
  todayDateKey = toLocalDateKey()
): StatsDashboardSnapshot {
  const { currentStreak, longestStreak, activeDaysCount } = calculateDailyStreak(
    store.daily,
    todayDateKey
  );

  // Build 7-day activity strip
  const weekdayFmt = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const last7Days: DayActivityPoint[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const key = shiftDateKey(todayDateKey, offset);
    const rec = store.daily[key];
    const totalSec = (rec?.listeningSeconds ?? 0) + (rec?.readingSeconds ?? 0);
    const dt = parseDateKey(key);
    last7Days.push({
      dateKey: key,
      label: offset === 0 ? 'Today' : weekdayFmt[dt.getDay()],
      minutes: Math.round(totalSec / 60),
      active: isDayActive(rec),
    });
  }

  const booksById = new Map(books.map((b) => [b.id, b]));
  const allBookIds = new Set<string>([
    ...books.map((b) => b.id),
    ...Object.keys(store.titles),
  ]);

  const breakdownMap: Record<StatsFormatCategory, FormatBreakdownEntry> = {
    book: {
      category: 'book',
      label: FORMAT_LABELS.book,
      totalTitles: 0,
      inProgressCount: 0,
      completedCount: 0,
      chaptersFinished: 0,
      timeSeconds: 0,
      pagesRead: 0,
      avgDailyMinutes: 0,
    },
    manga: {
      category: 'manga',
      label: FORMAT_LABELS.manga,
      totalTitles: 0,
      inProgressCount: 0,
      completedCount: 0,
      chaptersFinished: 0,
      timeSeconds: 0,
      pagesRead: 0,
      avgDailyMinutes: 0,
    },
    'light-novel': {
      category: 'light-novel',
      label: FORMAT_LABELS['light-novel'],
      totalTitles: 0,
      inProgressCount: 0,
      completedCount: 0,
      chaptersFinished: 0,
      timeSeconds: 0,
      pagesRead: 0,
      avgDailyMinutes: 0,
    },
    audiobook: {
      category: 'audiobook',
      label: FORMAT_LABELS.audiobook,
      totalTitles: 0,
      inProgressCount: 0,
      completedCount: 0,
      chaptersFinished: 0,
      timeSeconds: 0,
      pagesRead: 0,
      avgDailyMinutes: 0,
    },
  };

  let totalListeningSeconds = 0;
  let totalReadingSeconds = 0;
  let totalPagesRead = 0;
  let totalChaptersFinished = 0;
  let booksAndMangaCompleted = 0;
  let audiobooksCompleted = 0;

  const recentTitles: RecentTitleStat[] = [];

  for (const id of allBookIds) {
    const book = booksById.get(id);
    const stat = store.titles[id];
    const category: StatsFormatCategory = book
      ? classifyBookFormat(book)
      : stat.formatCategory;

    const progress = book ? Math.max(0, Math.min(100, book.progress ?? 0)) : stat.completedAt ? 100 : 0;
    const isCompleted = progress >= 100 || Boolean(stat?.completedAt);
    const isInProgress = !isCompleted && (progress > 0 || (stat?.readingSeconds ?? 0) > 0 || (stat?.listeningSeconds ?? 0) > 0);

    // Backfill listening seconds from existing audiobook playback progress if not yet tracked
    const backfilledListenSec =
      book && category === 'audiobook' && (book.currentSeconds ?? 0) > 0
        ? Math.floor(book.currentSeconds ?? 0)
        : 0;
    const listeningSeconds = Math.max(stat?.listeningSeconds ?? 0, backfilledListenSec);
    const readingSeconds = stat?.readingSeconds ?? 0;

    // Backfill pages read from chapterProgress if not yet tracked
    const backfilledPages =
      book?.chapterProgress
        ? Object.values(book.chapterProgress).reduce(
            (acc, ch) => acc + Math.max(0, ch.currentPage ?? 0),
            0
          )
        : 0;
    const pagesRead = Math.max(stat?.pagesRead ?? 0, backfilledPages);

    const backfilledChapters = book ? countCompletedChaptersFromBook(book) : 0;
    const chaptersFinished = Math.max(stat?.chaptersFinished ?? 0, backfilledChapters);

    const entry = breakdownMap[category];
    entry.totalTitles += 1;
    if (isCompleted) {
      entry.completedCount += 1;
      if (category === 'audiobook') {
        audiobooksCompleted += 1;
      } else {
        booksAndMangaCompleted += 1;
      }
    } else if (isInProgress) {
      entry.inProgressCount += 1;
    }

    entry.chaptersFinished += chaptersFinished;
    entry.timeSeconds += category === 'audiobook' ? listeningSeconds : readingSeconds;
    entry.pagesRead += pagesRead;

    totalListeningSeconds += listeningSeconds;
    totalReadingSeconds += readingSeconds;
    totalPagesRead += pagesRead;
    totalChaptersFinished += chaptersFinished;

    const lastActiveAt = Math.max(
      stat?.lastActiveAt ?? 0,
      book?.lastOpenedAt ?? 0,
      book?.updatedAt ?? 0
    );
    const completedAt = isCompleted
      ? stat?.completedAt ?? (book?.lastOpenedAt || book?.updatedAt || undefined)
      : undefined;

    if (isCompleted || isInProgress || listeningSeconds > 0 || readingSeconds > 0 || pagesRead > 0) {
      recentTitles.push({
        bookId: id,
        title: book?.title ?? stat.title,
        author: book?.author ?? stat.author,
        formatCategory: category,
        format: book?.format ?? stat.format,
        coverTheme: book?.coverTheme ?? stat.coverTheme,
        coverImageUrl: book?.coverImageUrl ?? stat?.coverImageUrl,
        progress,
        isCompleted,
        completedAt,
        lastActiveAt,
        timeSeconds: category === 'audiobook' ? listeningSeconds : readingSeconds,
        pagesRead,
        chaptersFinished,
        inLibrary: Boolean(book),
      });
    }
  }

  // Average daily pace per format across active days (minimum 1 day when time > 0)
  const paceDivisor = Math.max(1, activeDaysCount);
  const formatBreakdown = FORMAT_ORDER.map((cat) => {
    const item = breakdownMap[cat];
    return {
      ...item,
      avgDailyMinutes:
        item.timeSeconds > 0 ? Math.max(1, Math.round(item.timeSeconds / 60 / paceDivisor)) : 0,
    };
  });

  // Sort recent titles by most recently completed/active, then by total time spent
  recentTitles.sort((a, b) => {
    const aScore = a.completedAt ?? a.lastActiveAt;
    const bScore = b.completedAt ?? b.lastActiveAt;
    if (bScore !== aScore) return bScore - aScore;
    return b.timeSeconds - a.timeSeconds;
  });

  return {
    totalListeningSeconds,
    totalReadingSeconds,
    totalPagesRead,
    totalChaptersFinished,
    booksAndMangaCompleted,
    audiobooksCompleted,
    currentStreakDays: currentStreak,
    longestStreakDays: longestStreak,
    activeDaysCount,
    last7Days,
    formatBreakdown,
    recentTitles: recentTitles.slice(0, 8),
  };
}

export function formatDurationShort(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  if (minutes > 0) {
    return `${minutes}m`;
  }
  if (safe > 0) {
    return '<1m';
  }
  return '0m';
}
