import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { LibraryBook } from '../types/nocturne';
import {
  calculateDailyStreak,
  classifyBookFormat,
  computeStatsSnapshot,
  createEmptyUsageStats,
  formatDurationShort,
  loadUsageStats,
  recordBookCompletion,
  recordListeningActivity,
  recordReadingActivity,
  saveUsageStats,
} from './usageStats';

function makeBook(overrides: Partial<LibraryBook> = {}): LibraryBook {
  return {
    id: overrides.id ?? 'book-1',
    title: overrides.title ?? 'Dune',
    author: overrides.author ?? 'Frank Herbert',
    kind: overrides.kind ?? 'book',
    format: overrides.format ?? 'EPUB',
    sizeLabel: '2.4 MB',
    sizeMb: 2.4,
    progress: overrides.progress ?? 0,
    statusLabel: 'NEW',
    coverTheme: 'dune',
    location: 'local',
    cachedLocally: true,
    synopsis: overrides.synopsis ?? 'Desert planet epic.',
    year: 1965,
    lastOpenedAt: overrides.lastOpenedAt ?? Date.UTC(2026, 11, 16, 12, 0, 0),
    ...overrides,
  };
}

describe('usageStats tracking, aggregation & streak calculation', () => {
  it('classifies books, manga, light novels, and audiobooks accurately', () => {
    assert.equal(classifyBookFormat(makeBook({ kind: 'book', format: 'EPUB' })), 'book');
    assert.equal(classifyBookFormat(makeBook({ kind: 'manga', format: 'CBZ' })), 'manga');
    assert.equal(
      classifyBookFormat(
        makeBook({ kind: 'book', format: 'EPUB', sourceId: 'syosetu', title: 'Mushoku Tensei Vol. 1' })
      ),
      'light-novel'
    );
    assert.equal(
      classifyBookFormat(makeBook({ kind: 'audiobook', format: 'M4B' })),
      'audiobook'
    );
  });

  it('aggregates reading/listening activity and backfills existing library progress', () => {
    const epub = makeBook({
      id: 'b-epub',
      title: 'Project Hail Mary',
      kind: 'book',
      format: 'EPUB',
      progress: 100,
      chapterProgress: {
        'ch-1': { chapterId: 'ch-1', progress: 100, completed: true, currentPage: 18, updatedAt: 1000 },
        'ch-2': { chapterId: 'ch-2', progress: 100, completed: true, currentPage: 22, updatedAt: 2000 },
      },
    });
    const manga = makeBook({
      id: 'b-manga',
      title: 'Akira',
      kind: 'manga',
      format: 'CBZ',
      progress: 45,
      chapterProgress: {
        'm-1': { chapterId: 'm-1', progress: 100, completed: true, currentPage: 30, updatedAt: 3000 },
      },
    });
    const ln = makeBook({
      id: 'b-ln',
      title: 'Ascendance of a Bookworm Vol. 1',
      kind: 'book',
      format: 'EPUB',
      sourceId: 'readnovelfull',
      progress: 30,
    });
    const audio = makeBook({
      id: 'b-audio',
      title: 'The Hobbit',
      kind: 'audiobook',
      format: 'M4B',
      progress: 100,
      currentSeconds: 7200,
      totalChapters: 12,
    });

    const todayTs = new Date(2026, 11, 16, 14, 0, 0).getTime();
    let store = createEmptyUsageStats();
    store = recordReadingActivity(store, manga, {
      secondsDelta: 900,
      pagesTurned: 12,
      now: todayTs,
    });
    store = recordListeningActivity(store, audio, 1800, {
      chapterCompleted: true,
      bookCompleted: true,
      now: todayTs,
    });
    store = recordBookCompletion(store, epub, true, todayTs - 3600_000);

    const snapshot = computeStatsSnapshot(store, [epub, manga, ln, audio], '2026-12-16');

    // Audio backfills max(tracked 1800s, currentSeconds 7200s) = 7200s
    assert.equal(snapshot.totalListeningSeconds, 7200);
    assert.equal(snapshot.totalReadingSeconds, 900);
    assert.equal(snapshot.totalPagesRead, 70); // 18+22 (epub) + 30 (manga max(12, 30))
    assert.equal(snapshot.booksAndMangaCompleted, 1);
    assert.equal(snapshot.audiobooksCompleted, 1);
    assert.equal(snapshot.currentStreakDays, 1);

    const byCat = Object.fromEntries(
      snapshot.formatBreakdown.map((f) => [f.category, f])
    );
    assert.equal(byCat.book.completedCount, 1);
    assert.equal(byCat.manga.inProgressCount, 1);
    assert.equal(byCat['light-novel'].inProgressCount, 1);
    assert.equal(byCat.audiobook.completedCount, 1);
    assert.equal(byCat.audiobook.chaptersFinished, 12);
    assert.equal(snapshot.recentTitles.length, 4);
  });

  it('calculates consecutive daily streaks including yesterday grace period and longest streak', () => {
    const daily = {
      '2026-12-01': { listeningSeconds: 600, readingSeconds: 0, pagesRead: 0, chaptersFinished: 0 },
      '2026-12-02': { listeningSeconds: 0, readingSeconds: 300, pagesRead: 5, chaptersFinished: 0 },
      '2026-12-03': { listeningSeconds: 0, readingSeconds: 400, pagesRead: 8, chaptersFinished: 1 },
      '2026-12-04': { listeningSeconds: 120, readingSeconds: 0, pagesRead: 0, chaptersFinished: 0 },
      // gap
      '2026-12-14': { listeningSeconds: 180, readingSeconds: 0, pagesRead: 0, chaptersFinished: 0 },
      '2026-12-15': { listeningSeconds: 0, readingSeconds: 600, pagesRead: 10, chaptersFinished: 1 },
    };

    // On Dec 16 before today's session, grace period keeps 2-day streak from Dec 14-15 alive
    const graceResult = calculateDailyStreak(daily, '2026-12-16');
    assert.equal(graceResult.currentStreak, 2);
    assert.equal(graceResult.longestStreak, 4);
    assert.equal(graceResult.activeDaysCount, 6);

    // If user skips Dec 16 too, on Dec 17 streak resets to 0 while longest remains 4
    const brokenResult = calculateDailyStreak(daily, '2026-12-17');
    assert.equal(brokenResult.currentStreak, 0);
    assert.equal(brokenResult.longestStreak, 4);
  });

  it('persists and reloads stats cleanly via storage adapter and formats durations', () => {
    const mem = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
    };
    const book = makeBook({ id: 'persist-1' });
    const updated = recordReadingActivity(createEmptyUsageStats(), book, {
      secondsDelta: 120,
      pagesTurned: 4,
      now: new Date(2026, 11, 16, 10, 0, 0).getTime(),
    });
    saveUsageStats(updated, fakeStorage);
    const loaded = loadUsageStats(fakeStorage);
    assert.equal(loaded.titles['persist-1']?.pagesRead, 4);
    assert.equal(loaded.titles['persist-1']?.readingSeconds, 120);

    assert.equal(formatDurationShort(0), '0m');
    assert.equal(formatDurationShort(45), '<1m');
    assert.equal(formatDurationShort(300), '5m');
    assert.equal(formatDurationShort(3660), '1h 1m');
    assert.equal(formatDurationShort(7200), '2h');
  });
});
