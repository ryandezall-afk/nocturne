import type {
  ChapterItemClassification,
  DiscoverItem,
  LibraryBook,
  MediaKind,
  ResolvedSourceEntry,
  SeriesChapterEntry,
  SmartPickResult,
  SmartRoutingRules,
  SourceCoverageItem,
} from '../types/nocturne';
import { createStreamLibraryBook } from './librarySync';
import { formatNumberRanges } from './searchGrouping';
import {
  classifySourceItems,
  evaluateResolvedSources,
  type SmartPickTargetItem,
} from './smartPick';

export interface MissingChaptersReport {
  missingNumbers: number[];
  missingCount: number;
  rangeSummary: string;
  targetTotalChapters: number;
  coveredCount: number;
}

export interface SourceAdditionBreakdown {
  sourceId: string;
  sourceName: string;
  count: number;
  chapterNumbers: number[];
}

export interface SmartCompletionResult {
  mergedChapters: SeriesChapterEntry[];
  addedChapters: SeriesChapterEntry[];
  addedBySource: SourceAdditionBreakdown[];
  stillMissingNumbers: number[];
  summaryText: string;
}

export interface ManualMissingChapterCandidate {
  sourceId: string;
  sourceName: string;
  chapter: SeriesChapterEntry;
  smartScore: number;
}

export interface ManualMissingChapterOption {
  chapterNumber: number;
  candidates: ManualMissingChapterCandidate[];
}

function extractCanonicalInt(ch: {
  chapterNumber?: number;
  number?: number;
  numberLabel?: string;
  title?: string;
}): number | undefined {
  const raw = ch.chapterNumber ?? ch.number;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 1) {
    return Math.floor(raw);
  }
  const text = `${ch.numberLabel ?? ''} ${ch.title ?? ''}`;
  const m = text.match(/(?:ch(?:apter|\.)?|#)\s*(\d+(?:\.\d+)?)/i);
  if (m) {
    const parsed = Number(m[1]);
    if (Number.isFinite(parsed) && parsed >= 1) return Math.floor(parsed);
  }
  return undefined;
}

function extractSortNumber(ch: SeriesChapterEntry): number {
  if (typeof ch.chapterNumber === 'number' && Number.isFinite(ch.chapterNumber)) {
    return ch.chapterNumber;
  }
  const text = `${ch.numberLabel ?? ''} ${ch.title}`;
  const m = text.match(/(\d+(?:\.\d+)?)/);
  if (m) {
    const n = Number(m[1]);
    if (Number.isFinite(n)) return n;
  }
  return Number.MAX_SAFE_INTEGER;
}

/**
 * Sorts a multi-source chapter list in natural ascending chapter order.
 */
export function sortSeriesChaptersNaturally(
  chapters: SeriesChapterEntry[]
): SeriesChapterEntry[] {
  return [...chapters].sort((a, b) => {
    const na = extractSortNumber(a);
    const nb = extractSortNumber(b);
    if (na !== nb) return na - nb;
    return a.title.localeCompare(b.title, undefined, { numeric: true });
  });
}

/**
 * Converts a ResolvedSourceEntry's chapter items into clean SeriesChapterEntry rows
 * with explicit per-chapter source attribution, excluding skippable duplicates/bloat.
 */
export function sourceEntryToSeriesChapters(
  entry: ResolvedSourceEntry,
  options?: {
    classifications?: Record<string, ChapterItemClassification>;
    seriesTitle?: string;
    includeSkippable?: boolean;
  }
): SeriesChapterEntry[] {
  const classifications =
    options?.classifications ??
    classifySourceItems(entry.items, {
      unit: entry.unit,
      seriesTitle: options?.seriesTitle,
    });

  const out: SeriesChapterEntry[] = [];
  for (const ci of entry.items) {
    const cls = classifications[ci.id];
    if (!options?.includeSkippable && cls?.skipRecommended) {
      continue;
    }
    const rawNum =
      typeof ci.number === 'number' && Number.isFinite(ci.number)
        ? ci.number
        : cls?.canonicalNumber;
    out.push({
      id: ci.id,
      title: ci.title,
      chapterNumber: rawNum,
      numberLabel: ci.numberLabel ?? (rawNum !== undefined ? `Ch. ${rawNum}` : undefined),
      sourceId: entry.sourceId,
      sourceName: entry.sourceName,
      chapterUrl: ci.release.downloadUrl,
      chapterId: ci.release.mangadexChapterId ?? ci.id,
      mangadexChapterId: ci.release.mangadexChapterId,
      format: ci.format,
      sizeMb: ci.sizeMb,
      offlineDownloaded: false,
    });
  }
  return sortSeriesChaptersNaturally(out);
}

/**
 * Compares the chapters currently in a series (from the primary source or existing Library series)
 * against the real canonical series length and/or highest clean chapter across resolved sources,
 * returning exact missing chapter numbers (internal gaps + trailing gaps) and a formatted range summary.
 */
export function detectMissingChapters(options: {
  primaryChapters: Array<Pick<SeriesChapterEntry, 'chapterNumber' | 'numberLabel' | 'title'>> | SourceCoverageItem[];
  officialTotalChapters?: number | null;
  allResolvedSources?: ResolvedSourceEntry[];
  smartPickResult?: SmartPickResult | null;
}): MissingChaptersReport {
  const coveredInts = new Set<number>();
  let maxCovered = 0;

  for (const ch of options.primaryChapters) {
    const intNum = extractCanonicalInt(ch as { chapterNumber?: number; number?: number; numberLabel?: string; title?: string });
    if (intNum !== undefined && intNum >= 1) {
      coveredInts.add(intNum);
      if (intNum > maxCovered) maxCovered = intNum;
    }
  }

  let highestAcrossSources = maxCovered;
  if (options.allResolvedSources && options.allResolvedSources.length > 0) {
    for (const src of options.allResolvedSources) {
      const evalInfo = options.smartPickResult?.evaluationsBySourceId[src.sourceId];
      // Ignore spinoff/anthology mismatches when inferring highest real chapter
      if (evalInfo?.health.isSpinoffOrAnthologyMismatch) continue;

      if (src.items.length > 1) {
        const clsMap =
          evalInfo?.itemClassifications ?? classifySourceItems(src.items, { unit: src.unit });
        for (const item of src.items) {
          const cls = clsMap[item.id];
          if (cls?.skipRecommended) continue;
          const n = cls?.canonicalNumber ?? extractCanonicalInt(item);
          if (n !== undefined && n > highestAcrossSources) {
            // If official total is known, don't let spinoff overshoot inflate target above official
            if (
              options.officialTotalChapters &&
              options.officialTotalChapters > 0 &&
              n > options.officialTotalChapters
            ) {
              continue;
            }
            highestAcrossSources = n;
          }
        }
      } else if (src.itemCount > highestAcrossSources) {
        if (
          !options.officialTotalChapters ||
          src.itemCount <= options.officialTotalChapters
        ) {
          highestAcrossSources = src.itemCount;
        }
      }
    }
  }

  const targetTotalChapters =
    options.officialTotalChapters && options.officialTotalChapters > 0
      ? Math.max(options.officialTotalChapters, maxCovered)
      : highestAcrossSources;

  const missingNumbers: number[] = [];
  if (targetTotalChapters > 0) {
    for (let n = 1; n <= targetTotalChapters; n += 1) {
      if (!coveredInts.has(n)) {
        missingNumbers.push(n);
      }
    }
  }

  const rangeSummary =
    missingNumbers.length > 0 ? formatNumberRanges(missingNumbers, 'chapters') ?? '' : '';

  return {
    missingNumbers,
    missingCount: missingNumbers.length,
    rangeSummary,
    targetTotalChapters,
    coveredCount: coveredInts.size,
  };
}

/**
 * Computes the largest contiguous block of `targetMissing` numbers covered by `availableSet`.
 */
function computeMaxContiguousCoverage(
  targetMissing: number[],
  availableSet: Set<number>
): number {
  let maxRun = 0;
  let currentRun = 0;
  let prev = -999;
  for (const n of targetMissing) {
    if (availableSet.has(n)) {
      currentRun = n === prev + 1 ? currentRun + 1 : 1;
      if (currentRun > maxRun) maxRun = currentRun;
      prev = n;
    } else {
      currentRun = 0;
    }
  }
  return maxRun;
}

/**
 * Smart Gap-Filling Engine built on top of Smart Pick:
 * 1. Preserves all primary-source chapters without overwriting or duplicating them.
 * 2. Ranks secondary sources by Smart Pick cleanliness/score + largest contiguous block
 *    of missing chapters (minimizing source fragmentation).
 * 3. Fills each missing chapter from the highest-ranked secondary source that has it.
 * 4. Sorts the merged chapter list cleanly in natural chapter order and reports any
 *    chapters still missing across all enabled sources.
 */
export function smartCompleteSeriesChapters(options: {
  primaryChapters: SeriesChapterEntry[];
  primarySourceId?: string;
  missingNumbers: number[];
  secondarySources: ResolvedSourceEntry[];
  smartPickResult?: SmartPickResult | null;
  rules?: SmartRoutingRules;
  isConnected?: boolean;
  itemKind?: MediaKind;
  item?: SmartPickTargetItem;
}): SmartCompletionResult {
  const { primaryChapters, primarySourceId, missingNumbers, secondarySources } = options;

  const primaryCoveredInts = new Set<number>();
  for (const ch of primaryChapters) {
    const n = extractCanonicalInt(ch);
    if (n !== undefined) primaryCoveredInts.add(n);
  }

  // Only attempt to fill numbers genuinely missing from primary
  const remainingMissing = new Set<number>(
    missingNumbers.filter((n) => n >= 1 && !primaryCoveredInts.has(n))
  );

  if (remainingMissing.size === 0 || secondarySources.length === 0) {
    const sorted = sortSeriesChaptersNaturally(primaryChapters);
    const stillMissing = Array.from(remainingMissing).sort((a, b) => a - b);
    return {
      mergedChapters: sorted,
      addedChapters: [],
      addedBySource: [],
      stillMissingNumbers: stillMissing,
      summaryText:
        stillMissing.length === 0
          ? 'All chapters already complete.'
          : `${stillMissing.length} missing chapters not found on enabled sources.`,
    };
  }

  // Evaluate secondary sources with Smart Pick if not already evaluated
  const evalResult =
    options.smartPickResult ??
    (options.rules
      ? evaluateResolvedSources(secondarySources, {
          rules: options.rules,
          isConnected: options.isConnected ?? false,
          itemKind: options.itemKind ?? 'manga',
          item: options.item,
        })
      : null);

  interface IndexedSecondary {
    entry: ResolvedSourceEntry;
    smartScore: number;
    chaptersByInt: Map<number, SeriesChapterEntry[]>;
    availableInts: Set<number>;
  }

  const indexedSecondaries: IndexedSecondary[] = [];
  for (const src of secondarySources) {
    if (primarySourceId && src.sourceId === primarySourceId) continue;
    const evalInfo = evalResult?.evaluationsBySourceId[src.sourceId];
    if (evalInfo?.health.isSpinoffOrAnthologyMismatch) continue;

    const cleanChapters = sourceEntryToSeriesChapters(src, {
      classifications: evalInfo?.itemClassifications,
      seriesTitle: options.item?.title,
    });

    const chaptersByInt = new Map<number, SeriesChapterEntry[]>();
    const availableInts = new Set<number>();
    for (const ch of cleanChapters) {
      const n = extractCanonicalInt(ch);
      if (n === undefined) continue;
      if (!remainingMissing.has(n)) continue;
      const list = chaptersByInt.get(n) ?? [];
      list.push(ch);
      chaptersByInt.set(n, list);
      availableInts.add(n);
    }

    if (availableInts.size === 0) continue;

    indexedSecondaries.push({
      entry: src,
      smartScore: evalInfo?.score ?? 0,
      chaptersByInt,
      availableInts,
    });
  }

  const addedChapters: SeriesChapterEntry[] = [];
  const addedBySourceMap = new Map<string, SourceAdditionBreakdown>();

  // Greedy contiguous-aware selection: pick the highest-ranked secondary source
  // (Smart Pick cleanliness score + contiguous block coverage) and fill all missing
  // chapters it covers, repeating until no remaining missing chapters can be filled.
  const usedSourceIds = new Set<string>();
  while (remainingMissing.size > 0) {
    const missingSorted = Array.from(remainingMissing).sort((a, b) => a - b);
    let bestCandidate: IndexedSecondary | null = null;
    let bestComposite = -Infinity;

    for (const cand of indexedSecondaries) {
      if (usedSourceIds.has(cand.entry.sourceId)) continue;
      const overlapCount = missingSorted.filter((n) => cand.availableInts.has(n)).length;
      if (overlapCount === 0) continue;

      const maxContiguous = computeMaxContiguousCoverage(missingSorted, cand.availableInts);
      // Prioritize Smart Pick cleanliness/reliability first, then contiguous block & total missing coverage
      const composite = cand.smartScore + maxContiguous * 12 + overlapCount * 4;
      if (composite > bestComposite) {
        bestComposite = composite;
        bestCandidate = cand;
      }
    }

    if (!bestCandidate) break;
    usedSourceIds.add(bestCandidate.entry.sourceId);

    const pulledNumbers: number[] = [];
    for (const n of missingSorted) {
      const chs = bestCandidate.chaptersByInt.get(n);
      if (!chs || chs.length === 0) continue;
      addedChapters.push(...chs);
      pulledNumbers.push(n);
      remainingMissing.delete(n);
    }

    if (pulledNumbers.length > 0) {
      addedBySourceMap.set(bestCandidate.entry.sourceId, {
        sourceId: bestCandidate.entry.sourceId,
        sourceName: bestCandidate.entry.sourceName,
        count: pulledNumbers.length,
        chapterNumbers: pulledNumbers,
      });
    }
  }

  const mergedChapters = sortSeriesChaptersNaturally([
    ...primaryChapters,
    ...addedChapters,
  ]);
  const addedBySource = Array.from(addedBySourceMap.values());
  const stillMissingNumbers = Array.from(remainingMissing).sort((a, b) => a - b);

  let summaryText = '';
  if (addedChapters.length > 0) {
    const sourceNames = addedBySource.map((s) => s.sourceName).join(' & ');
    summaryText = `Added ${addedChapters.length} missing ${
      addedChapters.length === 1 ? 'chapter' : 'chapters'
    } from ${sourceNames}`;
    if (stillMissingNumbers.length > 0) {
      summaryText += ` (${stillMissingNumbers.length} still unavailable)`;
    }
  } else if (stillMissingNumbers.length > 0) {
    summaryText = `No enabled secondary source had the ${stillMissingNumbers.length} missing chapters.`;
  } else {
    summaryText = 'All chapters complete.';
  }

  return {
    mergedChapters,
    addedChapters,
    addedBySource,
    stillMissingNumbers,
    summaryText,
  };
}

/**
 * Builds the focused per-missing-chapter candidate list for the "Search Manually" UI.
 */
export function findManualMissingChapterOptions(
  missingNumbers: number[],
  secondarySources: ResolvedSourceEntry[],
  smartPickResult?: SmartPickResult | null,
  primarySourceId?: string,
  seriesTitle?: string
): ManualMissingChapterOption[] {
  const bySource = secondarySources
    .filter((s) => s.sourceId !== primarySourceId)
    .map((src) => {
      const evalInfo = smartPickResult?.evaluationsBySourceId[src.sourceId];
      const chapters = sourceEntryToSeriesChapters(src, {
        classifications: evalInfo?.itemClassifications,
        seriesTitle,
      });
      const mapByInt = new Map<number, SeriesChapterEntry>();
      for (const ch of chapters) {
        const n = extractCanonicalInt(ch);
        if (n !== undefined && !mapByInt.has(n)) {
          mapByInt.set(n, ch);
        }
      }
      return {
        src,
        smartScore: evalInfo?.score ?? 0,
        mapByInt,
      };
    });

  return [...missingNumbers]
    .sort((a, b) => a - b)
    .map((chapterNumber) => {
      const candidates: ManualMissingChapterCandidate[] = [];
      for (const item of bySource) {
        const ch = item.mapByInt.get(chapterNumber);
        if (ch) {
          candidates.push({
            sourceId: item.src.sourceId,
            sourceName: item.src.sourceName,
            chapter: ch,
            smartScore: item.smartScore,
          });
        }
      }
      candidates.sort((a, b) => b.smartScore - a.smartScore);
      return { chapterNumber, candidates };
    });
}

/**
 * Builds a lightweight ☁️ Online LibraryBook from a Smart Import merge (0 MB until user downloads chapters).
 */
export function buildSmartImportedLibraryBook(options: {
  item: DiscoverItem;
  primarySource: ResolvedSourceEntry;
  mergedChapters: SeriesChapterEntry[];
  officialTotalChapters?: number | null;
}): LibraryBook {
  const { item, primarySource, mergedChapters, officialTotalChapters } = options;
  const base = createStreamLibraryBook(item, primarySource.bestRelease, {
    sizeLabel: 'Online',
    sizeMb: 0,
    storageMode: 'stream',
    cachedLocally: false,
    sourceId: primarySource.sourceId,
    primarySourceName: primarySource.sourceName,
    mangadexMangaId: primarySource.mangadexMangaId ?? item.mangadexMangaId,
    seriesChapters: mergedChapters,
    downloadedChapterIds: [],
    totalChapters: mergedChapters.length || officialTotalChapters || item.totalChapters,
    officialTotalChapters:
      officialTotalChapters && officialTotalChapters > 0
        ? officialTotalChapters
        : item.officialChapterCount ?? item.totalChapters,
    aliases: item.aliases,
  });
  return base;
}
