import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { LibraryBook } from '../types/nocturne';
import {
  advanceAudioChapterTransition,
  computeChapterPlaybackMetrics,
  formatAudioTime,
  hasCrossedSingleFileChapterBoundary,
  isMultiTrackAudiobook,
  mapChapterScrubberToRawSeconds,
} from './audioChapterUtils';

const multiTrackBook: LibraryBook = {
  id: 'lv-odyssey',
  title: 'The Odyssey',
  author: 'Homer',
  kind: 'audiobook',
  format: 'MP3',
  sizeLabel: 'Stream',
  sizeMb: 0,
  durationSeconds: 3600,
  currentSeconds: 252, // 04:12 into Chapter 2
  currentChapter: 2,
  totalChapters: 3,
  progress: 40,
  statusLabel: '40% LISTENED',
  coverTheme: 'dune',
  location: 'stream',
  storageMode: 'stream',
  cachedLocally: false,
  synopsis: 'Epic poem.',
  year: 1900,
  lastOpenedAt: 1000,
  audioChapters: [
    { id: 'ch-1', title: 'Book 1', start: 0, end: 1200, streamUrl: 'https://example.com/1.mp3' },
    { id: 'ch-2', title: 'Book 2', start: 0, end: 1130, streamUrl: 'https://example.com/2.mp3' },
    { id: 'ch-3', title: 'Book 3', start: 0, end: 1270, streamUrl: 'https://example.com/3.mp3' },
  ],
};

const singleFileM4bBook: LibraryBook = {
  id: 'm4b-hail-mary',
  title: 'Project Hail Mary',
  author: 'Andy Weir',
  kind: 'audiobook',
  format: 'M4B',
  sizeLabel: '420 MB',
  sizeMb: 420,
  durationSeconds: 3600,
  currentSeconds: 1500, // 300s (05:00) into Chapter 2 (which starts at 1200 and ends at 2400)
  currentChapter: 2,
  totalChapters: 3,
  progress: 42,
  statusLabel: '42% LISTENED',
  coverTheme: 'hail-mary',
  location: 'local',
  storageMode: 'offline',
  cachedLocally: true,
  synopsis: 'Sci-fi survival.',
  year: 2021,
  lastOpenedAt: 2000,
  audioChapters: [
    { id: 'm4b-ch-1', title: 'Chapter 1: Waking Up', start: 0, end: 1200 },
    { id: 'm4b-ch-2', title: 'Chapter 2: Tau Ceti', start: 1200, end: 2400 },
    { id: 'm4b-ch-3', title: 'Chapter 3: Rocky', start: 2400, end: 3600 },
  ],
};

describe('audioChapterUtils chapter-scoped time & scrubber mapping', () => {
  it('computes chapter-scoped elapsed/remaining time and scrubber offset for multi-track MP3', () => {
    assert.equal(isMultiTrackAudiobook(multiTrackBook), true);

    const metrics = computeChapterPlaybackMetrics(multiTrackBook, 1130);
    assert.equal(metrics.mode, 'multi-track');
    assert.equal(metrics.chapterNumber, 2);
    assert.equal(metrics.totalChapters, 3);
    assert.equal(metrics.chapterTitle, 'Book 2');
    assert.equal(metrics.chapterElapsed, 252);
    assert.equal(metrics.chapterDuration, 1130);
    assert.equal(metrics.chapterRemaining, 878);
    assert.equal(formatAudioTime(metrics.chapterElapsed), '04:12');
    assert.equal(formatAudioTime(metrics.chapterRemaining), '14:38');

    // Scrubber maps 0 -> 1130 directly to raw audio seconds for multi-track
    assert.equal(mapChapterScrubberToRawSeconds(metrics, 0), 0);
    assert.equal(mapChapterScrubberToRawSeconds(metrics, 600), 600);
    assert.equal(mapChapterScrubberToRawSeconds(metrics, 5000), 1130);
  });

  it('computes chapter-scoped elapsed/remaining time and scrubber offset for single-file M4B', () => {
    assert.equal(isMultiTrackAudiobook(singleFileM4bBook), false);

    const metrics = computeChapterPlaybackMetrics(singleFileM4bBook);
    assert.equal(metrics.mode, 'single-file');
    assert.equal(metrics.chapterNumber, 2);
    assert.equal(metrics.chapterTitle, 'Chapter 2: Tau Ceti');
    assert.equal(metrics.chapterStart, 1200);
    assert.equal(metrics.chapterEnd, 2400);
    assert.equal(metrics.chapterDuration, 1200);
    assert.equal(metrics.chapterElapsed, 300); // 1500 - 1200
    assert.equal(metrics.chapterRemaining, 900);
    assert.equal(metrics.chapterProgressPct, 25);
    assert.equal(metrics.bookProgressPct, 42);

    // Scrubber 0 -> 1200 maps to raw file timestamps 1200 -> 2400
    assert.equal(mapChapterScrubberToRawSeconds(metrics, 0), 1200);
    assert.equal(mapChapterScrubberToRawSeconds(metrics, 450), 1650);
    assert.equal(mapChapterScrubberToRawSeconds(metrics, 1200), 2400);
  });
});

describe('audioChapterUtils automatic Audible-style chapter transitions', () => {
  it('marks finished chapter completed and resets chapter time to 0:00 on multi-track transition', () => {
    const result = advanceAudioChapterTransition(multiTrackBook);

    assert.equal(result.didTransition, true);
    assert.equal(result.reachedBookEnd, false);
    assert.equal(result.pausedForSleepTimer, false);
    assert.equal(result.updatedBook.currentChapter, 3);
    assert.equal(result.updatedBook.currentSeconds, 0);
    assert.equal(result.nextStreamUrl, 'https://example.com/3.mp3');
    assert.equal(result.updatedBook.chapterProgress?.['ch-2']?.completed, true);
    assert.equal(result.updatedBook.chapterProgress?.['ch-2']?.progress, 100);

    const nextMetrics = computeChapterPlaybackMetrics(result.updatedBook, 1270);
    assert.equal(nextMetrics.chapterNumber, 3);
    assert.equal(nextMetrics.chapterElapsed, 0);
    assert.equal(formatAudioTime(nextMetrics.chapterElapsed), '00:00');
  });

  it('detects single-file M4B chapter boundary, marks previous chapter finished, and resets new chapter elapsed to 0:00', () => {
    assert.equal(hasCrossedSingleFileChapterBoundary(singleFileM4bBook, 2390), false);
    assert.equal(hasCrossedSingleFileChapterBoundary(singleFileM4bBook, 2400), true);

    const result = advanceAudioChapterTransition(singleFileM4bBook);
    assert.equal(result.didTransition, true);
    assert.equal(result.reachedBookEnd, false);
    assert.equal(result.updatedBook.currentChapter, 3);
    assert.equal(result.updatedBook.currentSeconds, 2400);
    assert.equal(result.updatedBook.chapterProgress?.['m4b-ch-2']?.completed, true);

    const nextMetrics = computeChapterPlaybackMetrics(result.updatedBook);
    assert.equal(nextMetrics.chapterNumber, 3);
    assert.equal(nextMetrics.chapterTitle, 'Chapter 3: Rocky');
    assert.equal(nextMetrics.chapterElapsed, 0);
    assert.equal(nextMetrics.chapterRemaining, 1200);
  });

  it('pauses cleanly at chapter boundary when sleepTimerEndOfChapter is active', () => {
    const result = advanceAudioChapterTransition(singleFileM4bBook, {
      sleepTimerEndOfChapter: true,
    });
    assert.equal(result.pausedForSleepTimer, true);
    assert.equal(result.updatedBook.chapterProgress?.['m4b-ch-2']?.completed, true);
    assert.equal(result.updatedBook.currentChapter, 3);
    assert.equal(result.nextRawAudioTime, 2400);
  });

  it('marks final chapter and book 100% done when reaching end of last chapter', () => {
    const lastChapterBook: LibraryBook = {
      ...singleFileM4bBook,
      currentChapter: 3,
      currentSeconds: 3599,
    };
    const result = advanceAudioChapterTransition(lastChapterBook);
    assert.equal(result.reachedBookEnd, true);
    assert.equal(result.updatedBook.progress, 100);
    assert.equal(result.updatedBook.statusLabel, '100% DONE');
    assert.equal(result.updatedBook.chapterProgress?.['m4b-ch-3']?.completed, true);
  });
});
