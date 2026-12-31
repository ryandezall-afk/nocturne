import type {
  BookSourceMatch,
  DiscoverItem,
  FileFormat,
  MediaKind,
  ResolvedSourceEntry,
  SearchSource,
  SmartRoutingRules,
  SourceCoverageItem,
  SourceMediaType,
  SourceReleaseOption,
  SourceResolutionSnapshot,
  UnavailableSourceEntry,
} from '../types/nocturne';
import {
  companionProxy,
  fetchMangaDexChapterList,
  isServerServiceReady,
} from './api';
import { mapSourceResultToDiscoverItem } from './directSearch';
import { formatNumberRanges, normalizeKey, parseSeriesTitle } from './searchGrouping';
import { CloudflareBlockedError } from './sources/http';
import { getAdapterForSource } from './sources/registry';
import type { SourceChapter, SourceSearchResult } from './sources/types';
import {
  classifySourceItems,
  evaluateResolvedSources,
  type SmartPickTargetItem,
} from './smartPick';

export { classifySourceItems, evaluateResolvedSources } from './smartPick';
export { extractShelfmarkResultList } from './shelfmark';
import { describeProxyFailure, queryShelfmark } from './shelfmark';

export const STAGE2_SOURCE_TIMEOUT_MS = 7500;
export const STAGE2_SERVER_SOURCE_TIMEOUT_MS = 25000;

interface SuwayomiSourceInfo {
  id: string;
  name?: string;
  displayName?: string;
  lang?: string;
}

interface SuwayomiMangaHit {
  id: number;
  title?: string;
  thumbnailUrl?: string;
  inLibrary?: boolean;
}

function isLocalSuwayomiSource(src: SuwayomiSourceInfo): boolean {
  const id = String(src.id ?? '').trim();
  const name = String(src.name ?? src.displayName ?? '').trim().toLowerCase();
  return id === '0' || name === 'local source';
}

function pickSuwayomiCandidateSources(sources: SuwayomiSourceInfo[]): SuwayomiSourceInfo[] {
  const nonLocal = sources.filter((s) => !isLocalSuwayomiSource(s));
  const preferred = nonLocal.filter((s) => !s.lang || s.lang === 'en' || s.lang === 'all');
  return (preferred.length > 0 ? preferred : nonLocal).slice(0, 8);
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    let settled = false;
    const timer = globalThis.setTimeout(() => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      reject(new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    const onAbort = () => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        globalThis.clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

function getRelevantMediaTypes(item: DiscoverItem): Set<SourceMediaType> {
  if (item.isLightNovel) {
    return new Set(['light-novels', 'books']);
  }
  if (item.kind === 'manga') {
    return new Set(['manga']);
  }
  if (item.kind === 'audiobook') {
    return new Set(['audiobooks']);
  }
  if (item.kind === 'series') {
    if (item.format === 'CBZ' || item.format === 'CBR') return new Set(['manga']);
    if (item.format === 'M4B' || item.format === 'MP3') return new Set(['audiobooks']);
    return new Set(['books', 'audiobooks', 'light-novels']);
  }
  // Single book: also check audiobooks so users can see audio editions if available
  return new Set(['books', 'audiobooks']);
}

function sourceMatchesItem(source: SearchSource, item: DiscoverItem): boolean {
  if (!source.enabled) return false;
  const relevant = getRelevantMediaTypes(item);
  const types = source.mediaTypes ?? [];
  if (types.length === 0) return true;
  return types.some((t) => relevant.has(t));
}

function titlesMatch(candidateTitle: string, item: DiscoverItem): boolean {
  const nc = normalizeKey(candidateTitle);
  if (!nc) return false;

  const targetTerms = [item.title, ...(item.aliases ?? []), item.seriesName].filter(
    (t): t is string => Boolean(t && t.trim())
  );

  for (const raw of targetTerms) {
    const nt = normalizeKey(raw);
    if (!nt) continue;
    if (nc === nt || nc.includes(nt) || nt.includes(nc)) return true;

    const tokens = nt.split(/\s+/).filter((w) => w.length >= 3);
    if (tokens.length > 0) {
      const hits = tokens.filter((w) => nc.includes(w)).length;
      if (hits / tokens.length >= 0.65) return true;
    }
  }

  // Also check individual series book titles
  if (item.seriesBooks && item.seriesBooks.length > 0) {
    for (const book of item.seriesBooks) {
      const nb = normalizeKey(book.title);
      if (nb && (nc.includes(nb) || nb.includes(nc))) return true;
    }
  }

  return false;
}

const NOVEL_OR_ANTHOLOGY_RE = /\b(light\s+novel|web\s+novel|novel|anthology)\b/i;

function scoreTitleMatch(
  candidateTitle: string,
  targetTitle: string,
  aliases: string[] = [],
  options: { preferManga?: boolean } = {}
): number {
  const nc = normalizeKey(candidateTitle);
  const allTargets = [targetTitle, ...aliases].map((t) => normalizeKey(t)).filter(Boolean);
  let best = 0;
  for (const nt of allTargets) {
    if (nc === nt) {
      best = 100;
      break;
    }
    if (nc.startsWith(nt) || nt.startsWith(nc)) best = Math.max(best, 80);
    else if (nc.includes(nt) || nt.includes(nc)) best = Math.max(best, 65);
    else {
      const tokens = nt.split(/\s+/).filter((w) => w.length >= 3);
      if (tokens.length > 0) {
        const ratio = tokens.filter((w) => nc.includes(w)).length / tokens.length;
        best = Math.max(best, Math.round(ratio * 55));
      }
    }
  }

  // Penalize "Novel" / "Light Novel" / "Anthology" entries when the user selected a Manga/Manhwa
  if (
    options.preferManga &&
    NOVEL_OR_ANTHOLOGY_RE.test(candidateTitle) &&
    ![targetTitle, ...aliases].some((t) => NOVEL_OR_ANTHOLOGY_RE.test(t))
  ) {
    best = Math.max(1, best - 50);
  }

  return best;
}

function buildChapterCoverageItems(
  baseItem: DiscoverItem,
  source: SearchSource,
  chapters: SourceChapter[],
  fallbackResult: SourceSearchResult
): SourceCoverageItem[] {
  const isManga = baseItem.kind === 'manga' || fallbackResult.category === 'manga';
  const format: FileFormat = isManga ? 'CBZ' : fallbackResult.format || 'EPUB';

  return chapters.map((ch, idx) => {
    const numMatch = (ch.chapterNumber || ch.title).match(/(\d+(?:\.\d+)?)/);
    const num = numMatch ? Number(numMatch[1]) : idx + 1;
    const numberLabel = isManga ? `Ch. ${ch.chapterNumber || num}` : `Ch. ${ch.chapterNumber || num}`;
    const sizeMb = isManga ? (ch.pagesCount ? Math.max(4, Math.round(ch.pagesCount * 0.7)) : 16) : 0.4;
    const sizeLabel = isManga ? `${sizeMb} MB` : 'Stream';

    const rel: SourceReleaseOption = {
      id: `rel-${source.id}-${ch.id}`,
      sourceId: source.id,
      sourceName: source.name,
      sourceTier: source.tier,
      format,
      sizeLabel,
      sizeMb,
      durationLabel: ch.durationLabel,
      isDirect: source.tier === 'direct',
      qualityNote: `${source.name} · ${numberLabel}`,
      downloadUrl: ch.url,
      audioRssUrl: ch.audioUrl,
      mangadexChapterId: source.id === 'mangadex' ? ch.id : undefined,
    };

    return {
      id: `${source.id}-ch-${ch.id}`,
      title: ch.title || `${baseItem.title} — ${numberLabel}`,
      number: Number.isFinite(num) ? num : idx + 1,
      numberLabel,
      format,
      sizeLabel,
      sizeMb,
      durationLabel: ch.durationLabel,
      release: rel,
      discoverItem: {
        ...baseItem,
        id: `${source.id}-${fallbackResult.id}-ch-${ch.id}`,
        title: `${baseItem.title} — ${ch.title || numberLabel}`,
        sourceId: source.id,
        sourceName: source.name,
        sourceTier: source.tier,
        format,
        downloadUrl: ch.url,
        mangadexMangaId:
          source.id === 'mangadex' ? fallbackResult.externalId || baseItem.mangadexMangaId : undefined,
        releases: [rel],
      },
    };
  });
}

/**
 * Sorts resolved sources by most chapters/books first, with server/direct tie-breaking.
 */
export function sortResolvedSources(entries: ResolvedSourceEntry[]): ResolvedSourceEntry[] {
  return [...entries].sort((a, b) => {
    if (b.itemCount !== a.itemCount) return b.itemCount - a.itemCount;
    if (a.sourceTier !== b.sourceTier) return a.sourceTier === 'server' ? -1 : 1;
    return a.latencyMs - b.latencyMs;
  });
}

/**
 * Evaluates SmartRoutingRules and content-health metrics against resolved sources
 * to pick the `★ Smart Pick` source. Delegates to the unified `evaluateResolvedSources` engine.
 */
export function pickSmartSource(
  entries: ResolvedSourceEntry[],
  rules: SmartRoutingRules,
  isConnected: boolean,
  itemKind: MediaKind,
  item?: SmartPickTargetItem
): ResolvedSourceEntry | null {
  return evaluateResolvedSources(entries, {
    rules,
    isConnected,
    itemKind,
    item,
  }).winner;
}

export function isBookSeriesItem(item: DiscoverItem): boolean {
  if (item.kind === 'manga' || item.isLightNovel) return false;
  if (item.kind === 'series' && (item.format === 'CBZ' || item.format === 'CBR')) {
    return false;
  }
  return item.kind === 'series' || Boolean(item.seriesBooks && item.seriesBooks.length > 1);
}

const RELEASE_JUNK_RE =
  /\b(summary|study\s+guide|cliff\s*notes|sparknotes|workbook|companion\s+guide|sample|excerpt|preview)\b/i;
const RELEASE_OMNIBUS_RE =
  /\b(box\s*set|omnibus|complete\s+series|collection|books?\s+\d+\s*[-–to]+\s*\d+)\b/i;

/**
 * Scores a single book/audiobook release so Nocturne picks the highest-quality
 * version (preferred format, clean title, sane file size, higher seeds).
 */
export function scoreBookRelease(
  cov: Pick<SourceCoverageItem, 'title' | 'format' | 'sizeMb' | 'release'>,
  targetItem: DiscoverItem
): number {
  const isAudioTarget =
    targetItem.kind === 'audiobook' ||
    (targetItem.kind === 'series' &&
      (targetItem.format === 'M4B' || targetItem.format === 'MP3'));

  let score = 0;

  if (isAudioTarget) {
    if (cov.format === 'M4B') score += 120;
    else if (cov.format === 'MP3') score += 90;
    else score += 15;
  } else {
    if (cov.format === 'EPUB') score += 120;
    else if (cov.format === 'PDF') score += 65;
    else if (cov.format === 'CBZ' || cov.format === 'CBR') score += 40;
    else score += 15;
  }

  const titleLower = cov.title.toLowerCase();
  if (RELEASE_JUNK_RE.test(titleLower)) {
    score -= 150;
  }
  if (isAudioTarget) {
    if (/\bunabridged\b/i.test(titleLower)) score += 25;
    else if (/\babridged\b/i.test(titleLower)) score -= 40;
  }
  if (/\b(retail|official|illustrated|remastered)\b/i.test(titleLower)) {
    score += 10;
  }
  if (isBookSeriesItem(targetItem) && RELEASE_OMNIBUS_RE.test(titleLower)) {
    score -= 35;
  }

  const sizeMb = cov.sizeMb ?? 0;
  if (isAudioTarget) {
    if (sizeMb >= 50 && sizeMb <= 2000) score += 25;
    else if (sizeMb >= 10 && sizeMb < 50) score += 10;
    else if (sizeMb > 0 && sizeMb < 5) score -= 25;
  } else {
    if (sizeMb >= 0.3 && sizeMb <= 45) score += 25;
    else if (sizeMb > 45 && sizeMb <= 120) score += 5;
    else if (sizeMb > 0 && sizeMb < 0.1) score -= 25;
  }

  const seeds = cov.release.seeds ?? 0;
  if (seeds > 0) {
    score += Math.min(20, Math.round(Math.log10(seeds + 1) * 10));
  }

  if (normalizeKey(cov.title) === normalizeKey(targetItem.title)) {
    score += 15;
  }

  return score;
}

function findMatchingSeriesBook(
  cov: SourceCoverageItem,
  targetItem: DiscoverItem
): NonNullable<DiscoverItem['seriesBooks']>[number] | undefined {
  if (!targetItem.seriesBooks || targetItem.seriesBooks.length === 0) {
    return undefined;
  }
  const covNorm = normalizeKey(cov.title);
  // Prefer exact normalized title match first
  const exact = targetItem.seriesBooks.find((b) => {
    const bNorm = normalizeKey(b.title);
    return bNorm && covNorm === bNorm;
  });
  if (exact) return exact;

  // Next prefer longest substring match so "Dune Messiah" beats "Dune"
  const subMatches = targetItem.seriesBooks
    .filter((b) => {
      const bNorm = normalizeKey(b.title);
      return bNorm && (covNorm.includes(bNorm) || bNorm.includes(covNorm));
    })
    .sort((a, b) => normalizeKey(b.title).length - normalizeKey(a.title).length);
  if (subMatches.length > 0) return subMatches[0];

  if (cov.number !== undefined) {
    return targetItem.seriesBooks.find((b) => b.seriesPosition === cov.number);
  }
  return undefined;
}

/**
 * For book/audiobook series: collapses multiple releases of the same book into
 * the single best version of each book, ordered by series position.
 * For single books/audiobooks: sorts alternate releases best-first so index 0
 * is always the optimal edition while keeping alternates inspectable.
 */
export function dedupeSeriesBookItems(
  items: SourceCoverageItem[],
  targetItem: DiscoverItem
): SourceCoverageItem[] {
  if (items.length <= 1) return items;

  if (!isBookSeriesItem(targetItem)) {
    return [...items].sort(
      (a, b) => scoreBookRelease(b, targetItem) - scoreBookRelease(a, targetItem)
    );
  }

  interface GroupedCandidate {
    item: SourceCoverageItem;
    score: number;
    sortPos?: number;
    firstIndex: number;
  }

  const groups = new Map<string, GroupedCandidate>();

  items.forEach((cov, idx) => {
    const matchedBook = findMatchingSeriesBook(cov, targetItem);
    const parsed = parseSeriesTitle(cov.title);
    let groupKey: string;
    let sortPos: number | undefined;
    let normalizedCov = cov;

    if (matchedBook) {
      groupKey = `series:${normalizeKey(matchedBook.title)}`;
      sortPos = matchedBook.seriesPosition;
      if (cov.number === undefined && matchedBook.seriesPosition !== undefined) {
        normalizedCov = {
          ...cov,
          number: matchedBook.seriesPosition,
          numberLabel: cov.numberLabel || `Book ${matchedBook.seriesPosition}`,
        };
      }
    } else if (cov.number !== undefined) {
      groupKey = `num:${cov.number}`;
      sortPos = cov.number;
    } else if (parsed.number !== undefined) {
      groupKey = `num:${parsed.number}`;
      sortPos = parsed.number;
      normalizedCov = {
        ...cov,
        number: parsed.number,
        numberLabel: cov.numberLabel || parsed.numberLabel,
      };
    } else {
      const clean = normalizeKey(parsed.cleanTitle || cov.title);
      groupKey = `title:${clean || cov.id}`;
    }

    const score = scoreBookRelease(normalizedCov, targetItem);
    const existing = groups.get(groupKey);
    if (!existing) {
      groups.set(groupKey, { item: normalizedCov, score, sortPos, firstIndex: idx });
    } else if (score > existing.score) {
      groups.set(groupKey, {
        item: normalizedCov,
        score,
        sortPos: sortPos ?? existing.sortPos,
        firstIndex: existing.firstIndex,
      });
    }
  });

  return Array.from(groups.values())
    .sort((a, b) => {
      if (a.sortPos !== undefined && b.sortPos !== undefined && a.sortPos !== b.sortPos) {
        return a.sortPos - b.sortPos;
      }
      if (a.sortPos !== undefined && b.sortPos === undefined) return -1;
      if (a.sortPos === undefined && b.sortPos !== undefined) return 1;
      return a.firstIndex - b.firstIndex;
    })
    .map((g) => g.item);
}

export function attachBookMatches(
  targetMap: Record<string, BookSourceMatch[]>,
  item: DiscoverItem,
  entry: ResolvedSourceEntry
): void {
  if (!item.seriesBooks || item.seriesBooks.length === 0) {
    return;
  }

  for (const cov of entry.items) {
    const matchedBook = findMatchingSeriesBook(cov, item);
    if (!matchedBook) continue;

    const bookKey = normalizeKey(matchedBook.title);
    const list = targetMap[bookKey] ?? [];
    const candidate: BookSourceMatch = {
      bookKey,
      bookTitle: matchedBook.title,
      sourceId: entry.sourceId,
      sourceName: entry.sourceName,
      sourceTier: entry.sourceTier,
      protocolBadge: entry.protocolBadge,
      format: cov.format,
      sizeLabel: cov.sizeLabel,
      sizeMb: cov.sizeMb,
      durationLabel: cov.durationLabel,
      seeds: cov.release.seeds,
      vpnProtected: cov.release.vpnProtected,
      release: cov.release,
      discoverItem: cov.discoverItem,
    };

    const existingIdx = list.findIndex((m) => m.sourceId === entry.sourceId);
    if (existingIdx === -1) {
      list.push(candidate);
    } else {
      const existing = list[existingIdx];
      const existingScore = scoreBookRelease(
        {
          title: existing.discoverItem.title,
          format: existing.format,
          sizeMb: existing.sizeMb,
          release: existing.release,
        },
        item
      );
      const newScore = scoreBookRelease(cov, item);
      if (newScore > existingScore) {
        list[existingIdx] = candidate;
      }
    }
    targetMap[bookKey] = list;
  }
}

class SourceNoContentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SourceNoContentError';
  }
}

async function resolveDirectAdapterSource(
  source: SearchSource,
  item: DiscoverItem,
  signal: AbortSignal
): Promise<ResolvedSourceEntry | null> {
  const started = performance.now();
  const adapter = getAdapterForSource(source);

  const primaryQuery = item.title;
  let rawResults = await adapter.search(primaryQuery, signal);

  // If primary title had no good match and we have aliases (e.g. Romaji for manga), try top alias
  const matchingPrimary = rawResults.filter((r) => titlesMatch(r.title, item));
  if (matchingPrimary.length === 0 && item.aliases && item.aliases.length > 1) {
    const altAlias = item.aliases.find(
      (a) => normalizeKey(a) !== normalizeKey(primaryQuery) && /^[a-z0-9\s:'-]+$/i.test(a)
    );
    if (altAlias) {
      const altResults = await adapter.search(altAlias, signal);
      rawResults = [...rawResults, ...altResults];
    }
  }

  const preferManga = item.kind === 'manga' && !item.isLightNovel;
  const matched = rawResults
    .filter((r) => titlesMatch(r.title, item))
    .sort(
      (a, b) =>
        scoreTitleMatch(b.title, item.title, item.aliases, { preferManga }) -
        scoreTitleMatch(a.title, item.title, item.aliases, { preferManga })
    );

  if (matched.length === 0) {
    throw new SourceNoContentError('Not in catalog');
  }

  const latencyMs = Math.max(1, Math.round(performance.now() - started));
  const isChapterBased =
    item.kind === 'manga' ||
    Boolean(item.isLightNovel) ||
    source.mediaTypes.includes('manga') ||
    source.mediaTypes.includes('light-novels');
  const isAudioSource =
    item.kind === 'audiobook' || source.mediaTypes.includes('audiobooks');

  // For Manga / Web Novels: fetch live chapter list from the top-matched series entry
  if (isChapterBased) {
    const top = matched[0];
    let chapters: SourceChapter[] = [];
    let totalChapters = 0;

    if (source.id === 'mangadex' && (top.externalId || item.mangadexMangaId)) {
      const mdId = top.externalId || item.mangadexMangaId!;
      const mdList = await fetchMangaDexChapterList(mdId, 100);
      totalChapters = Math.max(mdList.total, mdList.chapters.length);
      chapters = mdList.chapters.map((c) => ({
        id: c.id,
        sourceId: 'mangadex',
        title: c.title,
        chapterNumber: c.chapter,
        url: `https://mangadex.org/chapter/${c.id}`,
        pagesCount: c.pages,
      }));
    } else if (adapter.getChapters) {
      chapters = await adapter.getChapters(top, signal);
      totalChapters = chapters.length;
    }

    if (chapters.length === 0) {
      throw new SourceNoContentError(
        `Matched "${top.title}" · 0 active chapters available`
      );
    }

    const mappedTop = mapSourceResultToDiscoverItem(top, source);
    const rawCovItems = buildChapterCoverageItems(mappedTop, source, chapters, top);
    const classifications = classifySourceItems(rawCovItems, {
      unit: 'chapters',
      seriesTitle: item.title,
    });
    const covItems = rawCovItems.map((ci) => ({
      ...ci,
      classification: classifications[ci.id],
    }));

    const nums = covItems
      .map((c) => c.number)
      .filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
    const rangeSummary = formatNumberRanges(nums, 'chapters');
    const count = Math.max(totalChapters, covItems.length);
    const coverageLabel = `${count} ${count === 1 ? 'Ch.' : 'Ch.'}${rangeSummary ? ` · ${rangeSummary}` : ''}`;
    const latestCh = covItems.length > 0 ? covItems[covItems.length - 1] : undefined;

    return {
      sourceId: source.id,
      sourceName: source.name,
      sourceTier: 'direct',
      protocolBadge: source.protocol === 'OPDS' ? 'OPDS' : 'Direct',
      matchedTitle: top.title,
      hasActiveContent: true,
      itemCount: count,
      unit: 'chapters',
      rangeSummary,
      coverageLabel,
      latestChapterLabel: latestCh?.numberLabel || latestCh?.title,
      bestFormat: mappedTop.format,
      items: covItems,
      bestRelease: covItems[0]?.release ?? mappedTop.releases[0],
      mangadexMangaId: source.id === 'mangadex' ? top.externalId : undefined,
      chaptersLoaded: true,
      latencyMs,
    };
  }

  // For Audiobooks: fetch live track list when available so users see exact track count & duration
  if (isAudioSource && adapter.getChapters) {
    const top = matched[0];
    const tracks = await adapter.getChapters(top, signal).catch(() => [] as SourceChapter[]);
    const mappedTop = mapSourceResultToDiscoverItem(top, source);
    if (tracks.length === 0 && !top.audioRssUrl && !mappedTop.downloadUrl) {
      throw new SourceNoContentError(`Matched "${top.title}" · 0 audio tracks`);
    }
    const covItems =
      tracks.length > 0
        ? tracks.map((tr, idx) => {
            const rel: SourceReleaseOption = {
              id: `rel-${source.id}-${tr.id}`,
              sourceId: source.id,
              sourceName: source.name,
              sourceTier: source.tier,
              format: mappedTop.format,
              sizeLabel: mappedTop.sizeLabel,
              sizeMb: mappedTop.sizeMb,
              durationLabel: tr.durationLabel || mappedTop.durationLabel,
              isDirect: true,
              qualityNote: `${source.name} · Track ${idx + 1}`,
              downloadUrl: tr.audioUrl || tr.url,
              audioRssUrl: top.audioRssUrl,
            };
            return {
              id: `${source.id}-tr-${tr.id}`,
              title: tr.title || `Track ${idx + 1}`,
              number: idx + 1,
              numberLabel: `Tr. ${idx + 1}`,
              format: mappedTop.format,
              sizeLabel: mappedTop.sizeLabel,
              sizeMb: mappedTop.sizeMb,
              durationLabel: tr.durationLabel,
              release: rel,
              discoverItem: {
                ...mappedTop,
                id: `${source.id}-${top.id}-tr-${tr.id}`,
                title: `${top.title} — ${tr.title || `Track ${idx + 1}`}`,
                downloadUrl: tr.audioUrl || tr.url,
                releases: [rel],
              },
            };
          })
        : [
            {
              id: mappedTop.id,
              title: mappedTop.title,
              number: 1,
              format: mappedTop.format,
              sizeLabel: mappedTop.sizeLabel,
              sizeMb: mappedTop.sizeMb,
              durationLabel: mappedTop.durationLabel,
              release: mappedTop.releases[0],
              discoverItem: mappedTop,
            },
          ];

    const trackCount = covItems.length;
    const durSuffix = mappedTop.durationLabel ? ` · ${mappedTop.durationLabel}` : '';
    return {
      sourceId: source.id,
      sourceName: source.name,
      sourceTier: 'direct',
      protocolBadge: source.protocol === 'OPDS' ? 'OPDS' : 'Direct',
      matchedTitle: top.title,
      hasActiveContent: true,
      itemCount: trackCount,
      unit: 'chapters',
      coverageLabel: `${trackCount} ${trackCount === 1 ? 'Track' : 'Tracks'}${durSuffix}`,
      bestFormat: mappedTop.format,
      items: covItems,
      bestRelease: covItems[0].release,
      chaptersLoaded: tracks.length > 0,
      latencyMs,
    };
  }

  // For Books & eBooks: map each matched book/edition, keeping the best version per book for series
  const rawCovItems: SourceCoverageItem[] = matched.map((r) => {
    const di = mapSourceResultToDiscoverItem(r, source);
    const parsed = parseSeriesTitle(r.title);
    return {
      id: di.id,
      title: parsed.cleanTitle || di.title,
      number: parsed.number,
      numberLabel: parsed.numberLabel,
      format: di.format,
      sizeLabel: di.sizeLabel,
      sizeMb: di.sizeMb,
      durationLabel: di.durationLabel,
      release: di.releases[0],
      discoverItem: di,
    };
  });
  const covItems = dedupeSeriesBookItems(rawCovItems, item);

  const count = covItems.length;
  const isSeries = isBookSeriesItem(item);
  const nums = covItems
    .map((c) => c.number)
    .filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
  const rangeSummary = formatNumberRanges(nums, 'books');
  const uniqueFormats = Array.from(new Set(covItems.map((c) => c.format))).join('/');
  const unitLabel = isSeries
    ? count === 1
      ? 'Book'
      : 'Books'
    : count === 1
      ? 'Edition'
      : 'Editions';

  return {
    sourceId: source.id,
    sourceName: source.name,
    sourceTier: 'direct',
    protocolBadge: source.protocol === 'OPDS' ? 'OPDS' : 'Direct',
    matchedTitle: matched[0]?.title,
    hasActiveContent: true,
    itemCount: count,
    unit: 'books',
    rangeSummary,
    coverageLabel: `${count} ${unitLabel} (${uniqueFormats})${rangeSummary ? ` · ${rangeSummary}` : ''}`,
    bestFormat: covItems[0].format,
    items: covItems,
    bestRelease: covItems[0].release,
    chaptersLoaded: true,
    latencyMs,
  };
}

async function resolveReadarrForTitle(item: DiscoverItem): Promise<ResolvedSourceEntry | null> {
  const started = performance.now();
  const term = item.isbn || item.title;
  const resp = await companionProxy<
    Array<{
      foreignBookId?: string;
      id?: number;
      title?: string;
      authorTitle?: string;
      author?: { authorName?: string };
      releaseDate?: string;
    }>
  >('readarr', {
    method: 'GET',
    path: '/api/v1/book/lookup',
    params: { term },
  });

  if (!resp) {
    throw new Error(describeProxyFailure('Readarr', resp));
  }
  if (!resp.ok) {
    throw new Error(describeProxyFailure('Readarr', resp));
  }
  if (!Array.isArray(resp.data)) return null;
  const matched = resp.data.filter((b) => b.title && titlesMatch(b.title, item));
  if (matched.length === 0) return null;

  const covItems: SourceCoverageItem[] = matched.slice(0, 12).map((b, idx) => {
    const title = b.title || item.title;
    const parsed = parseSeriesTitle(title);
    const id = `readarr-${b.foreignBookId ?? b.id ?? idx}`;
    const rel: SourceReleaseOption = {
      id: `rel-${id}`,
      sourceId: 'readarr-server',
      sourceName: 'Readarr (Home Server)',
      sourceTier: 'server',
      format: 'EPUB',
      sizeLabel: '3.2 MB',
      sizeMb: 3.2,
      vpnProtected: true,
      qualityNote: 'Home Server Readarr',
      readarrBookId: b.id,
      foreignBookId: b.foreignBookId,
    };
    return {
      id,
      title,
      number: parsed.number,
      numberLabel: parsed.numberLabel,
      format: 'EPUB',
      sizeLabel: '3.2 MB',
      sizeMb: 3.2,
      release: rel,
      discoverItem: {
        ...item,
        id,
        title,
        sourceId: 'readarr-server',
        sourceName: 'Readarr (Home Server)',
        sourceTier: 'server',
        format: 'EPUB',
        foreignBookId: b.foreignBookId,
        releases: [rel],
      },
    };
  });

  return {
    sourceId: 'readarr-server',
    sourceName: 'Readarr (Home Server)',
    sourceTier: 'server',
    protocolBadge: 'Home Server',
    itemCount: covItems.length,
    unit: 'books',
    coverageLabel: `${covItems.length} ${covItems.length === 1 ? 'Book' : 'Books'} · Readarr`,
    bestFormat: 'EPUB',
    items: covItems,
    bestRelease: covItems[0].release,
    chaptersLoaded: true,
    latencyMs: Math.max(1, Math.round(performance.now() - started)),
  };
}

async function resolveProwlarrForTitle(item: DiscoverItem): Promise<ResolvedSourceEntry | null> {
  const started = performance.now();
  const resp = await companionProxy<
    Array<{
      guid?: string;
      indexerId?: number;
      indexer?: string;
      title?: string;
      size?: number;
      seeders?: number;
      leechers?: number;
      downloadUrl?: string;
      magnetUrl?: string;
    }>
  >('prowlarr', {
    method: 'GET',
    path: '/api/v1/search',
    params: { query: item.title, type: 'search' },
  });

  if (!resp || !resp.ok) {
    throw new Error(describeProxyFailure('Prowlarr', resp));
  }
  if (!Array.isArray(resp.data)) return null;
  const matched = resp.data.filter((r) => r.title && titlesMatch(r.title, item));
  if (matched.length === 0) return null;

  const isSeries = isBookSeriesItem(item);
  const rawCovItems: SourceCoverageItem[] = matched
    .slice(0, isSeries ? 40 : 15)
    .map((r, idx) => {
      const rawTitle = r.title || item.title;
      const lower = rawTitle.toLowerCase();
      const format: FileFormat = lower.includes('m4b')
        ? 'M4B'
        : lower.includes('mp3')
          ? 'MP3'
          : lower.includes('cbz')
            ? 'CBZ'
            : lower.includes('pdf')
              ? 'PDF'
              : 'EPUB';
      const sizeMb = r.size ? +(r.size / (1024 * 1024)).toFixed(1) : 4.0;
      const sizeLabel = `${sizeMb >= 10 ? Math.round(sizeMb) : sizeMb} MB`;
      const parsed = parseSeriesTitle(rawTitle);
      const id = `prowlarr-${r.indexerId ?? 0}-${idx}`;
      const rel: SourceReleaseOption = {
        id: `rel-${id}`,
        sourceId: `prowlarr-idx-${r.indexerId ?? 0}`,
        sourceName: r.indexer || 'Prowlarr Torznab',
        sourceTier: 'server',
        format,
        sizeLabel,
        sizeMb,
        seeds: r.seeders ?? 0,
        peers: r.leechers ?? 0,
        vpnProtected: true,
        qualityNote: `Prowlarr · ${r.indexer || 'Torznab'}`,
        downloadUrl: r.downloadUrl,
        magnetUrl: r.magnetUrl,
        guid: r.guid,
        indexerId: r.indexerId,
      };
      return {
        id,
        title: parsed.cleanTitle || rawTitle,
        number: parsed.number,
        numberLabel: parsed.numberLabel,
        format,
        sizeLabel,
        sizeMb,
        release: rel,
        discoverItem: {
          ...item,
          id,
          title: parsed.cleanTitle || rawTitle,
          format,
          sizeLabel,
          sizeMb,
          seeds: r.seeders ?? 0,
          sourceId: rel.sourceId,
          sourceName: rel.sourceName,
          sourceTier: 'server',
          releases: [rel],
        },
      };
    });
  const covItems = dedupeSeriesBookItems(rawCovItems, item).slice(0, isSeries ? 40 : 15);
  const prowlarrUnit = isSeries
    ? covItems.length === 1
      ? 'Book'
      : 'Books'
    : covItems.length === 1
      ? 'Release'
      : 'Releases';

  return {
    sourceId: 'prowlarr-server',
    sourceName: 'Prowlarr (Home Server)',
    sourceTier: 'server',
    protocolBadge: 'VPN Torrent',
    itemCount: covItems.length,
    unit: 'books',
    coverageLabel: `${covItems.length} ${prowlarrUnit} · VPN Torrent`,
    bestFormat: covItems[0].format,
    items: covItems,
    bestRelease: covItems[0].release,
    chaptersLoaded: true,
    latencyMs: Math.max(1, Math.round(performance.now() - started)),
  };
}

async function resolveShelfmarkForTitle(item: DiscoverItem): Promise<ResolvedSourceEntry | null> {
  const started = performance.now();
  const isAudioItem = item.kind === 'audiobook';
  const rawList = await queryShelfmark(item.title, companionProxy, {
    author: item.author,
    resolveReleases: true,
    contentType: isAudioItem ? 'audiobook' : 'ebook',
  });

  const matched = rawList.filter((r) => titlesMatch(String(r.title ?? ''), item));
  if (matched.length === 0) return null;

  const isSeries = isBookSeriesItem(item);
  const rawCovItems: SourceCoverageItem[] = matched
    .slice(0, isSeries ? 40 : 20)
    .map((r, idx) => {
      const rawId = String(r.id ?? r.md5 ?? r.source_id ?? idx);
      const shelfmarkSource = typeof r.source === 'string' && r.source.trim() ? r.source.trim() : undefined;
      const shelfmarkSourceId =
        typeof r.source_id === 'string' && r.source_id.trim() ? r.source_id.trim() : undefined;
      const shelfmarkProvider =
        typeof r.provider === 'string' && r.provider.trim() ? r.provider.trim() : undefined;
      const title = String(r.title ?? item.title);
      const parsed = parseSeriesTitle(title);
      const fmtRaw = String(r.format ?? r.extension ?? '').toUpperCase();
      const isAudio =
        isAudioItem ||
        fmtRaw === 'M4B' ||
        fmtRaw === 'MP3' ||
        fmtRaw === 'M4A' ||
        String(r.content_type ?? r.media_type ?? '').toLowerCase().includes('audio');
      const format: FileFormat =
        fmtRaw === 'M4B'
          ? 'M4B'
          : fmtRaw === 'MP3' || fmtRaw === 'M4A'
            ? 'MP3'
            : fmtRaw === 'PDF'
              ? 'PDF'
              : fmtRaw === 'CBZ'
                ? 'CBZ'
                : isAudio
                  ? 'M4B'
                  : 'EPUB';
      const rawSize = r.size;
      let sizeMb = isAudio ? 240 : 3.2;
      let sizeLabel = isAudio ? '240 MB' : '3.2 MB';
      if (typeof rawSize === 'number' && rawSize > 0) {
        sizeMb = +(rawSize / (1024 * 1024)).toFixed(1);
        sizeLabel = `${sizeMb >= 10 ? Math.round(sizeMb) : sizeMb} MB`;
      } else if (typeof rawSize === 'string' && rawSize.trim()) {
        sizeLabel = rawSize.trim();
      }
      const id = `shelfmark-${rawId}`;
      const rel: SourceReleaseOption = {
        id: `rel-${id}`,
        sourceId: 'shelfmark-server',
        sourceName: 'Shelfmark (Home Server)',
        sourceTier: 'server',
        format,
        sizeLabel,
        sizeMb,
        vpnProtected: true,
        qualityNote: String(r.source ?? r.publisher ?? 'Shelfmark Home Server'),
        downloadUrl: typeof r.download_url === 'string' ? r.download_url : undefined,
        shelfmarkId: rawId,
        shelfmarkSource,
        shelfmarkSourceId,
        shelfmarkProvider,
        shelfmarkPayload: r,
      };
      return {
        id,
        title,
        number: parsed.number,
        numberLabel: parsed.numberLabel,
        format,
        sizeLabel,
        sizeMb,
        release: rel,
        discoverItem: {
          ...item,
          id,
          title,
          sourceId: 'shelfmark-server',
          sourceName: 'Shelfmark (Home Server)',
          sourceTier: 'server',
          format,
          sizeLabel,
          sizeMb,
          releases: [rel],
        },
      };
    });
  const covItems = dedupeSeriesBookItems(rawCovItems, item).slice(0, isSeries ? 40 : 12);
  const shelfmarkUnit = isSeries
    ? covItems.length === 1
      ? 'Book'
      : 'Books'
    : covItems.length === 1
      ? 'Release'
      : 'Releases';

  return {
    sourceId: 'shelfmark-server',
    sourceName: 'Shelfmark (Home Server)',
    sourceTier: 'server',
    protocolBadge: 'Home Server',
    itemCount: covItems.length,
    unit: 'books',
    coverageLabel: `${covItems.length} ${shelfmarkUnit} · Shelfmark`,
    bestFormat: covItems[0].format,
    items: covItems,
    bestRelease: covItems[0].release,
    chaptersLoaded: true,
    latencyMs: Math.max(1, Math.round(performance.now() - started)),
  };
}

async function resolveSuwayomiForTitle(item: DiscoverItem): Promise<ResolvedSourceEntry | null> {
  const started = performance.now();

  // 1. Try modern Suwayomi GraphQL API (/api/graphql) first; fall back to legacy REST (/api/v1)
  let useGraphql = false;
  let allSources: SuwayomiSourceInfo[] = [];

  const gqlSourcesResp = await companionProxy<{
    data?: { sources?: { nodes?: SuwayomiSourceInfo[] } };
    errors?: Array<{ message?: string }>;
  }>('suwayomi', {
    method: 'POST',
    path: '/api/graphql',
    body: {
      query: 'query { sources { nodes { id name displayName lang } } }',
    },
  });

  if (gqlSourcesResp?.ok && Array.isArray(gqlSourcesResp.data?.data?.sources?.nodes)) {
    useGraphql = true;
    allSources = gqlSourcesResp.data.data.sources.nodes;
  } else if (gqlSourcesResp?.ok && Array.isArray(gqlSourcesResp.data?.errors) && gqlSourcesResp.data.errors.length > 0) {
    const firstMsg = gqlSourcesResp.data.errors[0]?.message || 'GraphQL error';
    throw new Error(`Suwayomi GraphQL error: ${firstMsg}`);
  } else {
    const restSourcesResp = await companionProxy<SuwayomiSourceInfo[]>('suwayomi', {
      method: 'GET',
      path: '/api/v1/source/list',
    });
    if (restSourcesResp?.ok && Array.isArray(restSourcesResp.data)) {
      allSources = restSourcesResp.data;
    } else {
      throw new Error(describeProxyFailure('Suwayomi', gqlSourcesResp ?? restSourcesResp));
    }
  }

  const candidates = pickSuwayomiCandidateSources(allSources);
  if (candidates.length === 0) {
    throw new Error('No manga extensions installed in Suwayomi');
  }

  // Race candidate extensions so one slow/dead extension cannot block a fast match from another.
  let anyExtensionResponded = false;
  let lastExtensionError: string | undefined;

  const hit = await new Promise<{ src: SuwayomiSourceInfo; match: SuwayomiMangaHit } | null>((resolve) => {
    let settled = false;
    let remaining = candidates.length;

    const finish = (value: { src: SuwayomiSourceInfo; match: SuwayomiMangaHit } | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    for (const src of candidates) {
      const perExtensionSearch = (async () => {
        let list: SuwayomiMangaHit[] = [];
        if (useGraphql) {
          const searchResp = await companionProxy<{
            data?: { fetchSourceManga?: { mangas?: SuwayomiMangaHit[] } };
            errors?: Array<{ message?: string }>;
          }>('suwayomi', {
            method: 'POST',
            path: '/api/graphql',
            body: {
              query:
                'mutation FetchSourceManga($source: LongString!, $query: String!, $page: Int!) { fetchSourceManga(input: { source: $source, type: SEARCH, query: $query, page: $page }) { mangas { id title thumbnailUrl inLibrary } } }',
              variables: {
                source: String(src.id),
                query: item.title,
                page: 1,
              },
            },
          });
          if (searchResp?.ok && Array.isArray(searchResp.data?.data?.fetchSourceManga?.mangas)) {
            anyExtensionResponded = true;
            list = searchResp.data.data.fetchSourceManga.mangas;
          } else if (searchResp && !searchResp.ok) {
            lastExtensionError = describeProxyFailure('Suwayomi', searchResp);
          } else if (Array.isArray(searchResp?.data?.errors) && searchResp.data.errors.length > 0) {
            lastExtensionError = `Suwayomi GraphQL error: ${searchResp.data.errors[0]?.message || 'Extension search failed'}`;
          }
        } else {
          const searchResp = await companionProxy<{ mangaList?: SuwayomiMangaHit[] }>('suwayomi', {
            method: 'GET',
            path: `/api/v1/source/${encodeURIComponent(src.id)}/search`,
            params: { searchTerm: item.title, pageNum: 1 },
          });
          if (searchResp?.ok && Array.isArray(searchResp.data?.mangaList)) {
            anyExtensionResponded = true;
            list = searchResp.data.mangaList;
          } else if (searchResp && !searchResp.ok) {
            lastExtensionError = describeProxyFailure('Suwayomi', searchResp);
          }
        }

        const match = list.find((m) => m.title && titlesMatch(m.title, item));
        return match ? { src, match } : null;
      })();

      withTimeout(perExtensionSearch, 9000)
        .then((res) => {
          if (res) {
            finish(res);
          }
        })
        .catch((err) => {
          if (!lastExtensionError && err instanceof Error) {
            lastExtensionError = `Suwayomi extension search: ${err.message}`;
          }
        })
        .finally(() => {
          remaining -= 1;
          if (remaining <= 0) {
            finish(null);
          }
        });
    }
  });

  if (!hit) {
    if (!anyExtensionResponded && lastExtensionError) {
      throw new Error(lastExtensionError);
    }
    return null;
  }

  const { src, match } = hit;
  const mangaId = String(match.id);
  const title = match.title || item.title;
  const sourceLabel = src.displayName || src.name || 'Suwayomi';
  const rel: SourceReleaseOption = {
    id: `rel-suwayomi-${mangaId}`,
    sourceId: 'suwayomi-server',
    sourceName: 'Suwayomi (Home Server)',
    sourceTier: 'server',
    format: 'CBZ',
    sizeLabel: 'Server Download',
    sizeMb: 25,
    vpnProtected: true,
    qualityNote: `Suwayomi · ${sourceLabel}`,
    foreignBookId: mangaId,
  };

  return {
    sourceId: 'suwayomi-server',
    sourceName: 'Suwayomi (Home Server)',
    sourceTier: 'server',
    protocolBadge: 'Home Server',
    itemCount: 1,
    unit: 'chapters',
    coverageLabel: `${sourceLabel} · Suwayomi`,
    bestFormat: 'CBZ',
    items: [
      {
        id: `suwayomi-${mangaId}`,
        title,
        format: 'CBZ',
        sizeLabel: 'Server Download',
        sizeMb: 25,
        release: rel,
        discoverItem: {
          ...item,
          id: `suwayomi-${mangaId}`,
          title,
          sourceId: 'suwayomi-server',
          sourceName: 'Suwayomi (Home Server)',
          sourceTier: 'server',
          format: 'CBZ',
          releases: [rel],
        },
      },
    ],
    bestRelease: rel,
    chaptersLoaded: true,
    latencyMs: Math.max(1, Math.round(performance.now() - started)),
  };
}

export interface ResolveSourcesOptions {
  sources: SearchSource[];
  isServerConnected: boolean;
  signal?: AbortSignal;
  onUpdate: (snapshot: SourceResolutionSnapshot) => void;
}

/**
 * Stage 2: Lazy Progressive Per-Source Resolution.
 * Fans out in parallel across all enabled direct adapters and (when connected)
 * Home Server indexers, streaming each source result as soon as it resolves.
 */
export async function resolveSourcesForItem(
  item: DiscoverItem,
  options: ResolveSourcesOptions
): Promise<SourceResolutionSnapshot> {
  const { sources, isServerConnected, signal, onUpdate } = options;
  const enabledDirect = sources.filter(
    (s) => s.tier === 'direct' && sourceMatchesItem(s, item)
  );

  interface ResolverJob {
    sourceId: string;
    sourceName: string;
    timeoutMs?: number;
    run: (jobSignal: AbortSignal) => Promise<ResolvedSourceEntry | null>;
  }

  const jobs: ResolverJob[] = enabledDirect.map((src) => ({
    sourceId: src.id,
    sourceName: src.name,
    run: (jobSignal) => resolveDirectAdapterSource(src, item, jobSignal),
  }));

  // Only query configured Search & Download Backends (completely skip any `Not Configured` service).
  // Library & Reading servers (Kavita / Audiobookshelf / Komga) populate the Library tabs directly
  // and are intentionally excluded here so Discover stays focused on finding and downloading new titles.
  const isMangaItem =
    item.kind === 'manga' ||
    (item.kind === 'series' && (item.format === 'CBZ' || item.format === 'CBR'));

  if (!isMangaItem) {
    if (isServerServiceReady('shelfmark')) {
      jobs.push({
        sourceId: 'shelfmark-server',
        sourceName: 'Shelfmark (Server Download)',
        timeoutMs: STAGE2_SERVER_SOURCE_TIMEOUT_MS,
        run: () => resolveShelfmarkForTitle(item),
      });
    }
    if (isServerServiceReady('readarr')) {
      jobs.push({
        sourceId: 'readarr-server',
        sourceName: 'Readarr (Server Download)',
        timeoutMs: STAGE2_SERVER_SOURCE_TIMEOUT_MS,
        run: () => resolveReadarrForTitle(item),
      });
    }
  }

  if (isMangaItem && isServerServiceReady('suwayomi')) {
    jobs.push({
      sourceId: 'suwayomi-server',
      sourceName: 'Suwayomi (Server Download)',
      timeoutMs: STAGE2_SERVER_SOURCE_TIMEOUT_MS,
      run: () => resolveSuwayomiForTitle(item),
    });
  }

  if (isServerServiceReady('prowlarr') || (isServerConnected && isServerServiceReady('prowlarr'))) {
    jobs.push({
      sourceId: 'prowlarr-server',
      sourceName: 'Prowlarr (Server Indexers)',
      timeoutMs: STAGE2_SERVER_SOURCE_TIMEOUT_MS,
      run: () => resolveProwlarrForTitle(item),
    });
  }

  const resolvedList: ResolvedSourceEntry[] = [];
  const unavailableList: UnavailableSourceEntry[] = [];
  const bookMatchesByTitle: Record<string, BookSourceMatch[]> = {};
  let completedCount = 0;

  const emit = (done: boolean) => {
    const sorted = sortResolvedSources(resolvedList);
    onUpdate({
      itemId: item.id,
      status: done ? 'done' : 'resolving',
      totalSources: jobs.length,
      completedSources: completedCount,
      pendingSources: Math.max(0, jobs.length - completedCount),
      sources: sorted,
      unavailableSources: [...unavailableList],
      bookMatchesByTitle: { ...bookMatchesByTitle },
    });
  };

  if (jobs.length === 0) {
    const emptySnapshot: SourceResolutionSnapshot = {
      itemId: item.id,
      status: 'done',
      totalSources: 0,
      completedSources: 0,
      pendingSources: 0,
      sources: [],
      unavailableSources: [],
      bookMatchesByTitle: {},
    };
    onUpdate(emptySnapshot);
    return emptySnapshot;
  }

  emit(false);

  await Promise.all(
    jobs.map(async (job) => {
      const perSourceController = new AbortController();
      const onAbort = () => perSourceController.abort();
      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        const entry = await withTimeout(
          job.run(perSourceController.signal),
          job.timeoutMs ?? STAGE2_SOURCE_TIMEOUT_MS,
          signal
        );
        if (signal?.aborted) return;
        if (entry) {
          resolvedList.push(entry);
          attachBookMatches(bookMatchesByTitle, item, entry);
        } else {
          unavailableList.push({
            sourceId: job.sourceId,
            sourceName: job.sourceName,
            reason: 'Not in catalog',
          });
        }
      } catch (err) {
        if (signal?.aborted) return;
        const isBlocked = err instanceof CloudflareBlockedError;
        const reason = isBlocked
          ? `Cloudflare blocked (${err.status})`
          : err instanceof SourceNoContentError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Unavailable';
        unavailableList.push({
          sourceId: job.sourceId,
          sourceName: job.sourceName,
          reason,
          isBlocked,
        });
      } finally {
        signal?.removeEventListener('abort', onAbort);
        completedCount += 1;
        if (!signal?.aborted) {
          emit(completedCount >= jobs.length);
        }
      }
    })
  );

  const finalSnapshot: SourceResolutionSnapshot = {
    itemId: item.id,
    status: 'done',
    totalSources: jobs.length,
    completedSources: completedCount,
    pendingSources: 0,
    sources: sortResolvedSources(resolvedList),
    unavailableSources: [...unavailableList],
    bookMatchesByTitle: { ...bookMatchesByTitle },
  };
  return finalSnapshot;
}
