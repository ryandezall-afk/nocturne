import JSZip from 'jszip';
import type { LibraryBook, SeriesChapterEntry } from '../types/nocturne';
import {
  fetchAdapterChapterHtml,
  fetchAdapterStreamPages,
  fetchMangaDexChapterPages,
  streamHtmlChapter,
} from './api';
import { saveChapterBlob } from './localVault';
import { sourceFetch } from './sources/http';
import { getBuiltinAdapter, getImageRefererForUrl } from './sources/registry';
import type { SourceChapter } from './sources/types';

export interface ChapterDownloadProgress {
  progress: number;
  speedMbps: number;
  etaLabel: string;
}

export interface ChapterDownloadResult {
  chapterId: string;
  sizeBytes: number;
}

/**
 * Downloads a single chapter (manga CBZ or web-novel/book HTML JSON) using that chapter's
 * own source attribution (`sourceId`, `mangadexChapterId`, `chapterUrl`) and persists it
 * into `localVault.ts` under `bookId::chap::chapterId`.
 */
export async function downloadSeriesChapterToVault(
  book: LibraryBook,
  chapter: SeriesChapterEntry,
  options?: {
    signal?: AbortSignal;
    onProgress?: (p: ChapterDownloadProgress) => void;
  }
): Promise<ChapterDownloadResult> {
  const effectiveSourceId = chapter.sourceId || book.sourceId || 'direct';
  const isManga =
    book.kind === 'manga' ||
    chapter.format === 'CBZ' ||
    chapter.format === 'CBR' ||
    book.format === 'CBZ' ||
    book.format === 'CBR';

  options?.onProgress?.({ progress: 8, speedMbps: 0, etaLabel: 'Fetching list...' });

  if (isManga) {
    let pageUrls: string[] = [];
    let referer: string | undefined;

    if (chapter.mangadexChapterId || effectiveSourceId === 'mangadex') {
      const mdChId = chapter.mangadexChapterId || chapter.chapterId || chapter.id;
      referer = 'https://mangadex.org/';
      pageUrls = await fetchMangaDexChapterPages(mdChId);
    } else {
      const adapter = getBuiltinAdapter(effectiveSourceId);
      if (adapter?.getStreamPages && chapter.chapterUrl) {
        referer = adapter.imageReferer || getImageRefererForUrl(chapter.chapterUrl, effectiveSourceId);
        const srcCh: SourceChapter = {
          id: chapter.chapterId || chapter.id,
          sourceId: adapter.id,
          title: chapter.title,
          chapterNumber: chapter.chapterNumber !== undefined ? String(chapter.chapterNumber) : undefined,
          url: chapter.chapterUrl,
          headers: referer ? { Referer: referer } : undefined,
        };
        pageUrls = await fetchAdapterStreamPages(adapter.id, srcCh);
      }
    }

    if (pageUrls.length === 0) {
      throw new Error(`No downloadable pages found for ${chapter.title}.`);
    }

    const zip = new JSZip();
    const started = performance.now();
    let totalBytes = 0;

    for (let i = 0; i < pageUrls.length; i += 1) {
      if (options?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const url = pageUrls[i];
      const pageReferer = referer || getImageRefererForUrl(url, effectiveSourceId);
      const res = await sourceFetch(url, {
        headers: pageReferer ? { Referer: pageReferer } : undefined,
        signal: options?.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching page ${i + 1}`);
      }
      const contentType = res.headers.get('content-type') || 'image/jpeg';
      const buffer = await res.arrayBuffer();
      const ext = contentType.includes('png')
        ? 'png'
        : contentType.includes('webp')
          ? 'webp'
          : 'jpg';
      const padded = String(i + 1).padStart(4, '0');
      zip.file(`${padded}.${ext}`, buffer);
      totalBytes += buffer.byteLength;

      const elapsedSec = Math.max(0.2, (performance.now() - started) / 1000);
      const speedMbps = Number(((totalBytes * 8) / (elapsedSec * 1_000_000)).toFixed(1));
      const pct = Math.min(92, Math.round(12 + ((i + 1) / pageUrls.length) * 80));
      options?.onProgress?.({
        progress: pct,
        speedMbps,
        etaLabel: `${i + 1}/${pageUrls.length} pgs`,
      });
    }

    options?.onProgress?.({ progress: 96, speedMbps: 0, etaLabel: 'Packing CBZ...' });
    const cbzBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
    await saveChapterBlob(book.id, chapter.id, cbzBlob, 'CBZ', 'manga');
    options?.onProgress?.({ progress: 100, speedMbps: 0, etaLabel: 'Saved' });

    return { chapterId: chapter.id, sizeBytes: cbzBlob.size };
  }

  // Novel / Book chapter (HTML or text)
  let payload: { title: string; paragraphs: string[]; html?: string } | null = null;
  const adapter = getBuiltinAdapter(effectiveSourceId);
  if (adapter?.getChapterHtml && chapter.chapterUrl) {
    const srcCh: SourceChapter = {
      id: chapter.chapterId || chapter.id,
      sourceId: adapter.id,
      title: chapter.title,
      chapterNumber: chapter.chapterNumber !== undefined ? String(chapter.chapterNumber) : undefined,
      url: chapter.chapterUrl,
    };
    const loaded = await fetchAdapterChapterHtml(adapter.id, srcCh);
    payload = {
      title: loaded.title || chapter.title,
      paragraphs: loaded.paragraphs,
      html: loaded.html,
    };
  } else if (chapter.chapterUrl) {
    const live = await streamHtmlChapter(chapter.chapterUrl);
    payload = {
      title: live.title || chapter.title,
      paragraphs: live.paragraphs,
    };
  }

  if (!payload) {
    throw new Error(`No downloadable content found for ${chapter.title}.`);
  }

  options?.onProgress?.({ progress: 85, speedMbps: 0, etaLabel: 'Saving...' });
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  await saveChapterBlob(book.id, chapter.id, blob, 'EPUB', 'book');
  options?.onProgress?.({ progress: 100, speedMbps: 0, etaLabel: 'Saved' });

  return { chapterId: chapter.id, sizeBytes: blob.size };
}
