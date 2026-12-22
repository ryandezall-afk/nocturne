import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearServerChapterRequestsCache,
  getRemainingChapters,
  getServerChapterRequest,
  hasAnyServerDownloaderAvailable,
  recordServerChapterRequest,
  resolveActiveDownloaderForMedia,
  selectNextUnsentChapters,
  type ServerChapterEntry,
} from './serverChapterRequests';
import { createDefaultServerServicesState } from './serverServices';

const SAMPLE_CHAPTERS: ServerChapterEntry[] = Array.from({ length: 12 }, (_, idx) => ({
  id: `ch-${idx + 1}`,
  title: `Chapter ${idx + 1}`,
  chapterNumber: idx + 1,
  numberLabel: `Ch. ${idx + 1}`,
  suwayomiChapterId: 1000 + idx + 1,
}));

describe('serverChapterRequests', () => {
  beforeEach(() => {
    clearServerChapterRequestsCache();
  });

  it('tracks partial server requests and merges subsequent requests without duplicates', () => {
    const first = recordServerChapterRequest({
      title: 'Solo Leveling',
      kind: 'manga',
      backendId: 'suwayomi',
      mangaId: '42',
      sentChapterIds: ['ch-1', 'ch-2', 'ch-3'],
      totalChapters: 12,
    });
    assert.equal(first.sentCount, 3);
    assert.equal(first.totalChapters, 12);
    assert.equal(first.mangaId, '42');

    const second = recordServerChapterRequest({
      title: 'Solo Leveling',
      kind: 'manga',
      backendId: 'suwayomi',
      sentChapterIds: ['ch-3', 'ch-4', 'ch-5'],
      totalChapters: 12,
    });
    assert.equal(second.sentCount, 5);
    assert.deepEqual(second.sentChapterIds, ['ch-1', 'ch-2', 'ch-3', 'ch-4', 'ch-5']);

    const fetched = getServerChapterRequest('Solo Leveling', 'manga');
    assert.ok(fetched);
    assert.equal(fetched.sentCount, 5);
  });

  it('selects next N unsent chapters and skips already-sent or server-downloaded chapters', () => {
    const withServerFlag: ServerChapterEntry[] = SAMPLE_CHAPTERS.map((ch, idx) =>
      idx === 2 ? { ...ch, alreadyOnServer: true } : ch
    );
    const sentSet = new Set(['ch-1', 'ch-2']);

    const next3 = selectNextUnsentChapters(withServerFlag, sentSet, 3);
    assert.deepEqual(
      next3.map((c) => c.id),
      ['ch-4', 'ch-5', 'ch-6']
    );

    const remaining = getRemainingChapters(withServerFlag, sentSet);
    assert.equal(remaining.length, 9);
    assert.equal(remaining[0].id, 'ch-4');
  });

  it('resolves active downloader across all server-side configurations (Home Server & Direct)', () => {
    const state = createDefaultServerServicesState();
    assert.equal(hasAnyServerDownloaderAvailable(false, state), false);
    assert.equal(hasAnyServerDownloaderAvailable(true, state), true);

    state.services.shelfmark.enabled = true;
    state.services.shelfmark.url = 'http://192.168.1.50:8084';
    state.services.shelfmark.status = 'connected';
    state.services.suwayomi.enabled = true;
    state.services.suwayomi.url = 'http://192.168.1.50:4567';
    state.services.suwayomi.status = 'connected';

    assert.equal(hasAnyServerDownloaderAvailable(false, state), true);
    assert.equal(resolveActiveDownloaderForMedia(state, 'book').id, 'shelfmark');
    assert.equal(resolveActiveDownloaderForMedia(state, 'audiobook').id, 'shelfmark');
    assert.equal(resolveActiveDownloaderForMedia(state, 'manga').id, 'suwayomi');
    assert.equal(
      resolveActiveDownloaderForMedia(state, 'book', 'readarr-server').id,
      'readarr'
    );

    // Home Server auto-provisioned services (no direct manual URL) resolve properly
    const emptyState = createDefaultServerServicesState();
    const homeIds = new Set(['shelfmark', 'suwayomi']);
    assert.equal(resolveActiveDownloaderForMedia(emptyState, 'manga', undefined, homeIds).id, 'suwayomi');
    assert.equal(resolveActiveDownloaderForMedia(emptyState, 'book', undefined, homeIds).id, 'shelfmark');
    assert.equal(resolveActiveDownloaderForMedia(emptyState, 'audiobook', undefined, homeIds).id, 'shelfmark');
  });
});
