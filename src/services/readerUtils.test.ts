import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampPageInChapter,
  computeMultiColumnPageCount,
  formatChapterPageCounter,
  getChapterReadStatus,
  getDefaultEpubReadingMode,
  getDefaultMangaReadingMode,
  getLibraryReadButtonLabel,
  hasStartedReading,
  resolvePagedNavigation,
  stepPageInChapter,
} from './readerUtils';

describe('Library detail button label & per-chapter status', () => {
  it('returns "Start Reading" when progress is 0 and no chapter/page is saved', () => {
    const unreadBook = {
      progress: 0,
      currentChapter: 1,
      lastReadChapterId: undefined,
      chapterProgress: undefined,
    };
    assert.equal(hasStartedReading(unreadBook), false);
    assert.equal(getLibraryReadButtonLabel(unreadBook), 'Start Reading');
  });

  it('returns "Continue Reading" when progress > 0 or saved chapter/page exists', () => {
    assert.equal(
      getLibraryReadButtonLabel({ progress: 18, currentChapter: 1 }),
      'Continue Reading'
    );
    assert.equal(
      getLibraryReadButtonLabel({ progress: 0, lastReadChapterId: 'ch-3' }),
      'Continue Reading'
    );
    assert.equal(
      getLibraryReadButtonLabel({ progress: 0, currentChapter: 2 }),
      'Continue Reading'
    );
    assert.equal(
      getLibraryReadButtonLabel({
        progress: 0,
        chapterProgress: {
          'ch-1': { chapterId: 'ch-1', progress: 0, completed: false, currentPage: 4, totalPages: 20, updatedAt: 1 },
        },
      }),
      'Continue Reading'
    );
  });

  it('classifies chapter status into finished, in-progress (with page counter), and unread', () => {
    const unread = getChapterReadStatus(undefined);
    assert.equal(unread.status, 'unread');
    assert.equal(unread.badgeLabel, 'Unread');

    const inProgress = getChapterReadStatus({
      progress: 45,
      completed: false,
      currentPage: 9,
      totalPages: 20,
    });
    assert.equal(inProgress.status, 'in-progress');
    assert.equal(inProgress.badgeLabel, '45%');
    assert.equal(inProgress.detailLabel, 'In Progress • Page 9 of 20');

    const finishedByFlag = getChapterReadStatus({
      progress: 96,
      completed: true,
      currentPage: 20,
      totalPages: 20,
    });
    assert.equal(finishedByFlag.status, 'finished');
    assert.equal(finishedByFlag.badgeLabel, 'Finished');

    const finishedByPercent = getChapterReadStatus({
      progress: 100,
      completed: false,
    });
    assert.equal(finishedByPercent.status, 'finished');
    assert.equal(finishedByPercent.badgeLabel, 'Finished');
  });
});

describe('Default reader mode selection by media type', () => {
  it('defaults Manga / CBZ / CBR to vertical continuous scroll (webtoon)', () => {
    assert.equal(getDefaultMangaReadingMode({ kind: 'manga', format: 'CBZ' }), 'webtoon');
    assert.equal(getDefaultMangaReadingMode({ kind: 'manga', format: 'CBR' }), 'webtoon');
  });

  it('defaults Books / EPUBs / Light Novels to LTR horizontal paginated mode', () => {
    assert.equal(getDefaultEpubReadingMode({ kind: 'book', format: 'EPUB' }), 'paginated');
    assert.equal(getDefaultEpubReadingMode({ kind: 'book', format: 'PDF' }), 'paginated');
  });
});

describe('Bottom bar page-in-chapter navigation & swipe boundaries', () => {
  it('keeps bottom slider and prev/next page arrows strictly scoped to the current chapter', () => {
    // At first page of a 22-page chapter: stepping backward stays at 0 (never jumps chapters)
    assert.equal(stepPageInChapter(0, 22, -1), 0);
    // Stepping forward moves one page within the chapter
    assert.equal(stepPageInChapter(3, 22, 1), 4);
    assert.equal(stepPageInChapter(3, 22, -1), 2);
    // At last page of a 22-page chapter: stepping forward stays at 21 (never jumps chapters)
    assert.equal(stepPageInChapter(21, 22, 1), 21);

    // Scrubber clamping stays within [0, totalPages - 1]
    assert.equal(clampPageInChapter(-5, 14), 0);
    assert.equal(clampPageInChapter(99, 14), 13);
    assert.equal(formatChapterPageCounter(3, 22), 'Page 4 of 22');
  });

  it('computes reflowable multi-column page counts accurately from viewport dimensions', () => {
    assert.equal(computeMultiColumnPageCount(640, 640, 32), 1);
    assert.equal(computeMultiColumnPageCount(640 * 4 + 32 * 3, 640, 32), 4);
    assert.equal(computeMultiColumnPageCount(0, 640, 32), 1);
  });

  it('transitions chapters on horizontal swipe past first/last page boundaries', () => {
    // Inside chapter: stays on page
    assert.deepEqual(
      resolvePagedNavigation({
        currentPageIndex: 2,
        totalPagesInChapter: 10,
        stepDelta: 1,
        hasPrevChapter: true,
        hasNextChapter: true,
      }),
      { action: 'page', nextPageIndex: 3 }
    );

    // Swipe forward past last page -> next-chapter
    assert.deepEqual(
      resolvePagedNavigation({
        currentPageIndex: 9,
        totalPagesInChapter: 10,
        stepDelta: 1,
        hasPrevChapter: true,
        hasNextChapter: true,
      }),
      { action: 'next-chapter' }
    );

    // Swipe backward past Page 1 -> prev-chapter
    assert.deepEqual(
      resolvePagedNavigation({
        currentPageIndex: 0,
        totalPagesInChapter: 10,
        stepDelta: -1,
        hasPrevChapter: true,
        hasNextChapter: true,
      }),
      { action: 'prev-chapter' }
    );

    // No adjacent chapter -> none
    assert.deepEqual(
      resolvePagedNavigation({
        currentPageIndex: 0,
        totalPagesInChapter: 10,
        stepDelta: -1,
        hasPrevChapter: false,
        hasNextChapter: true,
      }),
      { action: 'none' }
    );
  });
});
