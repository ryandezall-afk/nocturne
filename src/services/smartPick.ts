import type {
  ChapterItemClassification,
  CoverageUnit,
  DiscoverItem,
  MediaKind,
  QueueOrigin,
  ResolvedSourceEntry,
  SearchSource,
  SmartPickResult,
  SmartRoutingRules,
  SourceCoverageBreakdown,
  SourceCoverageItem,
  SourceDiagnosticBadge,
  SourceHealthMetrics,
  SourceReleaseOption,
  SourceSmartEvaluation,
} from '../types/nocturne';
import { normalizeKey } from './searchGrouping';
import { hasAnyConnectedDownloader } from './serverServices';

const NOVEL_OR_ANTHOLOGY_RE = /\b(light\s+novel|web\s+novel|novel|anthology)\b/i;

const SPINOFF_TITLE_RE =
  /\b(spin[\s-]?off|side\s+stor(?:y|ies)|gaiden|anthology|fanbook|databook|character\s+book|guidebook|official\s+guide|coloring\s+book|after\s+story|companion)\b/i;

const OMNIBUS_TITLE_RE =
  /\b(omnibus|box\s*set|boxed\s*set|complete\s+(?:series|collection|trilogy|set)|3\s*-?\s*in\s*-?\s*1|2\s*-?\s*in\s*-?\s*1|bundle)\b/i;

const ITEM_SPINOFF_OR_NOTICE_RE =
  /\b(spin[\s-]?off|side\s+stor(?:y|ies)|gaiden|anthology|fanbook|databook|author(?:'s)?\s+note|hiatus\s+notice|announcement|notice\s*:|promo\b|preview\b|trailer|teaser|collab(?:oration)?|crossover|companion|notice\s+of|important\s+notice|translator(?:'s)?\s+note)\b/i;

const ITEM_EXTRA_RE =
  /\b(omake|extra\b|bonus\b|special\b|interlude|afterword|postscript|4[\s-]?koma|yonkoma|mini[\s-]?chapter|short\s+story|sidestory|volume\s+extra|vol\.?\s*\d+\s*extra)\b/i;

const EXPLICIT_PART_RE =
  /\b(?:part|pt\.?)\s*(\d+)(?:\s*(?:of|\/)\s*(\d+))?\b|\((\d+)\s*\/\s*(\d+)\)/i;

export type SmartPickTargetItem = Pick<
  DiscoverItem,
  | 'title'
  | 'kind'
  | 'isLightNovel'
  | 'totalChapters'
  | 'totalVolumes'
  | 'volumeCount'
  | 'status'
  | 'officialChapterCount'
  | 'officialVolumeCount'
  | 'officialBookCount'
  | 'seriesStatus'
  | 'officialCountVerified'
  | 'seriesBooks'
  | 'aliases'
>;

export interface EvaluateSourcesOptions {
  rules: SmartRoutingRules;
  isConnected: boolean;
  itemKind: MediaKind;
  item?: SmartPickTargetItem;
  sourcesById?: Map<string, SearchSource>;
  /** When true, connected server downloaders (Shelfmark / Suwayomi / Readarr) are prioritized as primary */
  preferServerDownloaders?: boolean;
}

export function isServerDownloadBackend(
  entry: Pick<ResolvedSourceEntry, 'sourceId' | 'protocolBadge'>
): boolean {
  return (
    entry.sourceId === 'shelfmark-server' ||
    entry.sourceId === 'suwayomi-server' ||
    entry.sourceId === 'prowlarr-server' ||
    entry.sourceId.startsWith('prowlarr-idx-') ||
    entry.sourceId === 'readarr-server' ||
    entry.protocolBadge === 'Home Server' ||
    entry.protocolBadge === 'VPN Torrent'
  );
}

function formatUnitShort(unit: CoverageUnit): string {
  if (unit === 'chapters') return 'Ch.';
  if (unit === 'volumes') return 'Vol.';
  return 'Book';
}

function formatUnitPlural(unit: CoverageUnit, count: number): string {
  if (unit === 'chapters') return 'ch';
  if (unit === 'volumes') return count === 1 ? 'vol' : 'vols';
  return count === 1 ? 'book' : 'books';
}

function isOngoingStatus(status?: string): boolean {
  if (!status) return false;
  return /\b(releasing|ongoing|publishing|hiatus)\b/i.test(status);
}

/**
 * Resolves the canonical official target count & unit for a DiscoverItem, if known.
 * Returns null when the series is ongoing without a known final count or when unverified.
 */
export function resolveOfficialTarget(
  item: SmartPickTargetItem | undefined,
  entries: ResolvedSourceEntry[],
  itemKind: MediaKind
): { count: number | null; unit: CoverageUnit | null } {
  if (!item) return { count: null, unit: null };

  const primaryUnit: CoverageUnit =
    entries[0]?.unit ?? (itemKind === 'manga' ? 'chapters' : 'books');

  if (itemKind === 'manga' || item.isLightNovel) {
    const chCount = item.officialChapterCount ?? item.totalChapters;
    const volCount = item.officialVolumeCount ?? item.totalVolumes;

    if (primaryUnit === 'volumes' && volCount && volCount > 0) {
      return { count: volCount, unit: 'volumes' };
    }
    if (chCount && chCount > 0) {
      return { count: chCount, unit: 'chapters' };
    }
    if (volCount && volCount > 0 && primaryUnit !== 'chapters') {
      return { count: volCount, unit: 'volumes' };
    }
    // Ongoing series with null official count -> fallback mode
    if (isOngoingStatus(item.seriesStatus ?? item.status)) {
      return { count: null, unit: primaryUnit };
    }
    return { count: null, unit: primaryUnit };
  }

  // Books / Book Series / Audiobooks
  if (item.officialBookCount && item.officialBookCount > 0 && item.officialCountVerified) {
    return { count: item.officialBookCount, unit: 'books' };
  }
  if (item.officialVolumeCount && item.officialVolumeCount > 0 && item.officialCountVerified) {
    return { count: item.officialVolumeCount, unit: 'volumes' };
  }
  return { count: null, unit: primaryUnit };
}

function extractItemNumber(item: SourceCoverageItem): number | undefined {
  if (typeof item.number === 'number' && Number.isFinite(item.number)) {
    return item.number;
  }
  const sourceStr = `${item.numberLabel ?? ''} ${item.title}`;
  const match = sourceStr.match(/(?:ch(?:apter|\.)?|vol(?:ume|\.)?|book|#)\s*(\d+(?:\.\d+)?)/i);
  if (match) {
    const n = Number(match[1]);
    if (Number.isFinite(n)) return n;
  }
  const bare = (item.numberLabel ?? '').match(/(\d+(?:\.\d+)?)/);
  if (bare) {
    const n = Number(bare[1]);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function extractExplicitPart(title: string): { partIndex: number; partTotal?: number } | null {
  const m = title.match(EXPLICIT_PART_RE);
  if (!m) return null;
  if (m[1]) {
    const idx = Number(m[1]);
    const total = m[2] ? Number(m[2]) : undefined;
    if (Number.isFinite(idx) && idx >= 1) {
      return { partIndex: idx, partTotal: total && Number.isFinite(total) ? total : undefined };
    }
  }
  if (m[3]) {
    const idx = Number(m[3]);
    const total = m[4] ? Number(m[4]) : undefined;
    if (Number.isFinite(idx) && idx >= 1) {
      return { partIndex: idx, partTotal: total && Number.isFinite(total) ? total : undefined };
    }
  }
  return null;
}

function stripSeriesPrefix(title: string, seriesTitle?: string): string {
  if (!seriesTitle) return title;
  const escaped = seriesTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return title.replace(new RegExp(escaped, 'ig'), '').trim();
}

export interface ClassifyItemsOptions {
  unit?: CoverageUnit;
  seriesTitle?: string;
}

/**
 * Classifies every chapter/book item in a source into:
 * - main (canonical required upload)
 * - duplicate (alternate/duplicate upload of an already-covered chapter — safe to skip)
 * - split-part (part of a split release, e.g. 12.1 / 12.2 or Part 1 / Part 2)
 * - extra (.5 bonus / omake / special — optional)
 * - spinoff (side story / author note / notice / anthology — optional)
 */
export function classifySourceItems(
  items: SourceCoverageItem[],
  options: ClassifyItemsOptions = {}
): Record<string, ChapterItemClassification> {
  const unit = options.unit ?? 'chapters';
  const unitPrefix = formatUnitShort(unit);
  const result: Record<string, ChapterItemClassification> = {};
  if (items.length === 0) return result;

  interface ParsedItem {
    item: SourceCoverageItem;
    index: number;
    num?: number;
    baseInt?: number;
    frac: number;
    explicitPart: { partIndex: number; partTotal?: number } | null;
    isSpinoffKeyword: boolean;
    isExtraKeyword: boolean;
  }

  const parsed: ParsedItem[] = items.map((item, index) => {
    const cleanForKeywords = stripSeriesPrefix(item.title, options.seriesTitle);
    const num = extractItemNumber(item);
    const baseInt = num !== undefined ? Math.floor(num) : undefined;
    const frac = num !== undefined ? Number((num - Math.floor(num)).toFixed(4)) : 0;
    return {
      item,
      index,
      num,
      baseInt,
      frac,
      explicitPart: extractExplicitPart(cleanForKeywords),
      isSpinoffKeyword: ITEM_SPINOFF_OR_NOTICE_RE.test(cleanForKeywords),
      isExtraKeyword: ITEM_EXTRA_RE.test(cleanForKeywords),
    };
  });

  // Track which integer chapters have whole releases vs fractional sub-parts
  const wholeByInt = new Map<number, ParsedItem[]>();
  const fractionalByInt = new Map<number, ParsedItem[]>();
  const explicitPartByInt = new Map<number, ParsedItem[]>();

  for (const p of parsed) {
    if (p.isSpinoffKeyword) continue;
    if (p.baseInt === undefined) continue;

    if (p.explicitPart && p.frac === 0) {
      const list = explicitPartByInt.get(p.baseInt) ?? [];
      list.push(p);
      explicitPartByInt.set(p.baseInt, list);
    } else if (p.frac > 0) {
      const list = fractionalByInt.get(p.baseInt) ?? [];
      list.push(p);
      fractionalByInt.set(p.baseInt, list);
    } else if (!p.isExtraKeyword) {
      const list = wholeByInt.get(p.baseInt) ?? [];
      list.push(p);
      wholeByInt.set(p.baseInt, list);
    }
  }

  // Determine which integer chapters are truly split releases (e.g., .1/.2/.3 or Part 1/Part 2)
  // vs. standalone .5 extras
  const splitGroups = new Map<number, ParsedItem[]>();
  for (const [baseInt, fracs] of fractionalByInt.entries()) {
    const hasNonHalfFrac = fracs.some((f) => Math.abs(f.frac - 0.5) > 0.001);
    const hasExplicitPart = fracs.some((f) => f.explicitPart !== null);
    if (hasNonHalfFrac || hasExplicitPart) {
      splitGroups.set(baseInt, fracs);
    }
  }
  for (const [baseInt, parts] of explicitPartByInt.entries()) {
    if (parts.length > 1 || parts.some((p) => (p.explicitPart?.partIndex ?? 0) > 1)) {
      const existing = splitGroups.get(baseInt) ?? [];
      splitGroups.set(baseInt, [...existing, ...parts]);
    } else {
      // Single "Part 1" without Part 2 -> treat as whole unless explicitly partTotal > 1
      for (const p of parts) {
        if ((p.explicitPart?.partTotal ?? 1) > 1) {
          const existing = splitGroups.get(baseInt) ?? [];
          splitGroups.set(baseInt, [...existing, p]);
        } else {
          const list = wholeByInt.get(baseInt) ?? [];
          list.push(p);
          wholeByInt.set(baseInt, list);
        }
      }
    }
  }

  // 1. Classify Spinoffs / Notices first
  for (const p of parsed) {
    if (p.isSpinoffKeyword) {
      result[p.item.id] = {
        role: 'spinoff',
        canonicalNumber: p.baseInt,
        label: 'Spinoff / Author Note — optional',
        shortBadge: 'Spinoff',
        skipRecommended: true,
      };
    }
  }

  // 2. Classify Whole Chapters (pick best canonical upload as 'main', others as 'duplicate')
  for (const [baseInt, group] of wholeByInt.entries()) {
    // Pick best canonical upload: prefer non-generic title, larger size, then earliest order
    const ranked = [...group].sort((a, b) => {
      const aHasDesc = a.item.title.length > 12 ? 1 : 0;
      const bHasDesc = b.item.title.length > 12 ? 1 : 0;
      if (bHasDesc !== aHasDesc) return bHasDesc - aHasDesc;
      if (b.item.sizeMb !== a.item.sizeMb) return b.item.sizeMb - a.item.sizeMb;
      return a.index - b.index;
    });

    const canonical = ranked[0];
    result[canonical.item.id] = {
      role: 'main',
      canonicalNumber: baseInt,
      label: `Main ${unitPrefix} ${baseInt}`,
      shortBadge: 'Main',
      skipRecommended: false,
    };

    for (let i = 1; i < ranked.length; i += 1) {
      const dup = ranked[i];
      result[dup.item.id] = {
        role: 'duplicate',
        canonicalNumber: baseInt,
        label: `Duplicate of ${unitPrefix} ${baseInt} — safe to skip`,
        shortBadge: 'Duplicate',
        skipRecommended: true,
      };
    }
  }

  // 3. Classify Split Parts (e.g., 12.1, 12.2, 12.3 or Part 1, Part 2)
  for (const [baseInt, group] of splitGroups.entries()) {
    const hasWholeChapter = wholeByInt.has(baseInt);
    const sortedParts = [...group].sort((a, b) => {
      if (a.frac !== b.frac) return a.frac - b.frac;
      const pa = a.explicitPart?.partIndex ?? 1;
      const pb = b.explicitPart?.partIndex ?? 1;
      if (pa !== pb) return pa - pb;
      return a.index - b.index;
    });

    // Deduplicate identical sub-part numbers (e.g., two 12.1 uploads)
    const seenSubKeys = new Set<string>();
    const uniqueParts: ParsedItem[] = [];
    for (const p of sortedParts) {
      const subKey =
        p.frac > 0 ? `f:${p.frac}` : `p:${p.explicitPart?.partIndex ?? p.index}`;
      if (seenSubKeys.has(subKey)) {
        const displayNum = p.num ?? baseInt;
        result[p.item.id] = {
          role: 'duplicate',
          canonicalNumber: baseInt,
          label: `Duplicate of ${unitPrefix} ${displayNum} — safe to skip`,
          shortBadge: 'Duplicate',
          skipRecommended: true,
        };
      } else {
        seenSubKeys.add(subKey);
        uniqueParts.push(p);
      }
    }

    const totalParts = Math.max(
      uniqueParts.length,
      ...uniqueParts.map((u) => u.explicitPart?.partTotal ?? 0)
    );

    uniqueParts.forEach((p, idx) => {
      const partIdx = p.explicitPart?.partIndex ?? idx + 1;
      result[p.item.id] = {
        role: 'split-part',
        canonicalNumber: baseInt,
        partIndex: partIdx,
        partTotal: totalParts > 1 ? totalParts : undefined,
        label: hasWholeChapter
          ? `Part ${partIdx} of ${unitPrefix} ${baseInt} (full chapter already present — safe to skip)`
          : `Part ${partIdx} of ${unitPrefix} ${baseInt} (split release)`,
        shortBadge: totalParts > 1 ? `Part ${partIdx}/${totalParts}` : `Part ${partIdx}`,
        skipRecommended: hasWholeChapter,
      };
    });
  }

  // 4. Classify remaining items (Extras, .5 chapters, or unnumbered main items)
  for (const p of parsed) {
    if (result[p.item.id]) continue;

    if (p.isExtraKeyword || (p.frac > 0 && Math.abs(p.frac - 0.5) <= 0.001)) {
      result[p.item.id] = {
        role: 'extra',
        canonicalNumber: p.baseInt,
        label:
          p.frac > 0
            ? 'Bonus / .5 Extra — optional'
            : 'Extra / Omake — optional',
        shortBadge: 'Extra',
        skipRecommended: true,
      };
    } else if (p.frac > 0) {
      // Unpaired fractional chapter (e.g. standalone 12.5 or 12.1)
      result[p.item.id] = {
        role: 'extra',
        canonicalNumber: p.baseInt,
        label: `Bonus / Extra (${unitPrefix} ${p.num}) — optional`,
        shortBadge: 'Extra',
        skipRecommended: true,
      };
    } else {
      result[p.item.id] = {
        role: 'main',
        canonicalNumber: p.baseInt,
        label:
          p.baseInt !== undefined
            ? `Main ${unitPrefix} ${p.baseInt}`
            : `Main ${unitPrefix}`,
        shortBadge: 'Main',
        skipRecommended: false,
      };
    }
  }

  return result;
}

function detectTitleMismatch(
  entry: ResolvedSourceEntry,
  item: SmartPickTargetItem | undefined,
  itemKind: MediaKind
): { isSpinoffOrAnthologyMismatch: boolean; isNovelOrAnthology: boolean; isOmnibusOrBoxSet: boolean } {
  const matched = entry.matchedTitle?.trim() ?? '';
  if (!matched) {
    return { isSpinoffOrAnthologyMismatch: false, isNovelOrAnthology: false, isOmnibusOrBoxSet: false };
  }

  const targetTexts = [item?.title, ...(item?.aliases ?? [])].filter(
    (t): t is string => Boolean(t && t.trim())
  );

  const isOmnibusOrBoxSet =
    OMNIBUS_TITLE_RE.test(matched) && !targetTexts.some((t) => OMNIBUS_TITLE_RE.test(t));

  const isNovelOrAnthology =
    itemKind === 'manga' &&
    !item?.isLightNovel &&
    NOVEL_OR_ANTHOLOGY_RE.test(matched) &&
    !targetTexts.some((t) => NOVEL_OR_ANTHOLOGY_RE.test(t));

  const isSpinoff =
    SPINOFF_TITLE_RE.test(matched) &&
    !targetTexts.some((t) => SPINOFF_TITLE_RE.test(t));

  // Also check if matchedTitle has a clear subtitle like "Series: Ragnarok" / "Series Side Story" when target doesn't
  const isSpinoffOrAnthologyMismatch = isNovelOrAnthology || isSpinoff;

  return { isSpinoffOrAnthologyMismatch, isNovelOrAnthology, isOmnibusOrBoxSet };
}

/**
 * Computes content-health metrics and per-item classifications for a single ResolvedSourceEntry.
 */
export function analyzeSourceHealth(
  entry: ResolvedSourceEntry,
  options: {
    item?: SmartPickTargetItem;
    itemKind: MediaKind;
    officialTargetCount: number | null;
  }
): {
  health: SourceHealthMetrics;
  itemClassifications: Record<string, ChapterItemClassification>;
  isNovelOrAnthology: boolean;
} {
  const itemClassifications = classifySourceItems(entry.items, {
    unit: entry.unit,
    seriesTitle: options.item?.title,
  });

  const rawItemCount = Math.max(entry.itemCount, entry.items.length);
  const isStubEntry = entry.items.length <= 1 && entry.itemCount > 1;

  let duplicateCount = 0;
  let splitPartCount = 0;
  let extraCount = 0;
  let spinoffItemCount = 0;
  const coveredMainNumbers = new Set<number>();

  for (const cov of entry.items) {
    const cls = itemClassifications[cov.id];
    if (!cls) continue;
    if (cls.role === 'duplicate') duplicateCount += 1;
    else if (cls.role === 'split-part') {
      splitPartCount += 1;
      if (cls.canonicalNumber !== undefined && cls.canonicalNumber >= 1) {
        coveredMainNumbers.add(cls.canonicalNumber);
      }
    } else if (cls.role === 'extra') extraCount += 1;
    else if (cls.role === 'spinoff') spinoffItemCount += 1;
    else if (cls.role === 'main') {
      if (cls.canonicalNumber !== undefined && cls.canonicalNumber >= 1) {
        coveredMainNumbers.add(cls.canonicalNumber);
      }
    }
  }

  let uniqueMainUnits: number;
  if (isStubEntry) {
    uniqueMainUnits = entry.itemCount;
  } else if (coveredMainNumbers.size > 0) {
    if (entry.itemCount > entry.items.length && entry.items.length >= 10) {
      // Paged source (e.g. first 100 of 180 chapters): estimate unique main units proportionally
      const mainRatio = coveredMainNumbers.size / entry.items.length;
      uniqueMainUnits = Math.max(coveredMainNumbers.size, Math.round(entry.itemCount * mainRatio));
    } else {
      uniqueMainUnits = coveredMainNumbers.size;
    }
  } else {
    // Unnumbered items (e.g. single book editions or tracks without numbers)
    const nonSkipCount = entry.items.filter((i) => !itemClassifications[i.id]?.skipRecommended).length;
    uniqueMainUnits = Math.max(1, nonSkipCount || entry.itemCount);
  }

  // Gap detection on sorted unique positive integer chapters/books
  let gapCount = 0;
  if (!isStubEntry && coveredMainNumbers.size >= 2) {
    const sortedNums = Array.from(coveredMainNumbers).sort((a, b) => a - b);
    const first = sortedNums[0];
    // Missing opening chapters if series starts at e.g. Ch. 3 instead of Ch. 1
    if (first > 1 && first <= 10) {
      gapCount += first - 1;
    }
    for (let i = 1; i < sortedNums.length; i += 1) {
      const diff = sortedNums[i] - sortedNums[i - 1];
      if (diff > 1) {
        gapCount += diff - 1;
      }
    }
  }

  const { isSpinoffOrAnthologyMismatch, isNovelOrAnthology, isOmnibusOrBoxSet } =
    detectTitleMismatch(entry, options.item, options.itemKind);

  const targetCount = options.officialTargetCount;
  const missingCount =
    targetCount !== null && targetCount > 0
      ? Math.max(0, targetCount - uniqueMainUnits)
      : null;
  const overshootCount =
    targetCount !== null && targetCount > 0
      ? Math.max(0, rawItemCount - targetCount)
      : null;
  const coverageRatio =
    targetCount !== null && targetCount > 0 ? uniqueMainUnits / targetCount : null;

  const hasCleanNumbering =
    duplicateCount === 0 &&
    splitPartCount === 0 &&
    gapCount === 0 &&
    !isSpinoffOrAnthologyMismatch;

  return {
    health: {
      rawItemCount,
      uniqueMainUnits,
      duplicateCount,
      splitPartCount,
      extraCount,
      spinoffItemCount,
      gapCount,
      missingCount,
      overshootCount,
      coverageRatio,
      isSpinoffOrAnthologyMismatch,
      isOmnibusOrBoxSet,
      hasCleanNumbering,
    },
    itemClassifications,
    isNovelOrAnthology,
  };
}

function buildDiagnostics(
  entry: ResolvedSourceEntry,
  health: SourceHealthMetrics,
  officialTargetCount: number | null,
  officialTargetUnit: CoverageUnit | null,
  isNovelOrAnthology: boolean
): { reasonBadges: SourceDiagnosticBadge[]; warnings: string[] } {
  const reasonBadges: SourceDiagnosticBadge[] = [];
  const warnings: string[] = [];
  const unitLabel = formatUnitPlural(officialTargetUnit ?? entry.unit, officialTargetCount ?? 2);

  if (health.isSpinoffOrAnthologyMismatch) {
    const label = isNovelOrAnthology ? 'Anthology / Novel mismatch' : 'Spinoff mismatch';
    reasonBadges.push({ label, tone: 'danger' });
    warnings.push(label);
  }

  if (officialTargetCount !== null && officialTargetCount > 0) {
    const isNearExact =
      (health.missingCount ?? 0) <= 1 &&
      (health.overshootCount ?? 0) <= 2 &&
      health.hasCleanNumbering;

    if (isNearExact) {
      reasonBadges.push({
        label: `Matches official ${officialTargetCount} ${unitLabel}`,
        tone: 'positive',
      });
    } else if ((health.missingCount ?? 0) > 0) {
      const msg = `Missing ${health.missingCount} ${unitLabel}`;
      reasonBadges.push({ label: msg, tone: 'warning' });
      warnings.push(msg);
    }

    if ((health.overshootCount ?? 0) > 2) {
      const msg = `Includes spinoffs/extras (+${health.overshootCount} over official)`;
      reasonBadges.push({ label: msg, tone: 'warning' });
      warnings.push(msg);
    }
  }

  if (health.hasCleanNumbering && health.rawItemCount > 1) {
    reasonBadges.push({ label: 'Clean numbering', tone: 'positive' });
  }

  if (health.duplicateCount > 0) {
    const msg = `${health.duplicateCount} duplicate ${health.duplicateCount === 1 ? 'upload' : 'uploads'}`;
    reasonBadges.push({ label: msg, tone: 'warning' });
    warnings.push(msg);
  }

  if (health.splitPartCount > 0) {
    const msg = 'Split chapters detected';
    reasonBadges.push({ label: msg, tone: 'warning' });
    warnings.push(msg);
  }

  if (health.gapCount > 0) {
    const msg =
      health.gapCount === 1
        ? '1 numbering gap detected'
        : `Numbering gaps detected (${health.gapCount} missing)`;
    reasonBadges.push({ label: msg, tone: 'warning' });
    warnings.push(msg);
  }

  if (health.isOmnibusOrBoxSet) {
    reasonBadges.push({ label: 'Omnibus / Box set', tone: 'neutral' });
  }

  return { reasonBadges, warnings };
}

/**
 * Unified Smart Pick Evaluator.
 * Evaluates every ResolvedSourceEntry against official series counts (when known),
 * content-health metrics (unique main-line units, duplicates, split chapters, gaps,
 * spinoff/anthology bloat), and SmartRoutingRules.
 */
export function evaluateResolvedSources(
  entries: ResolvedSourceEntry[],
  options: EvaluateSourcesOptions
): SmartPickResult {
  const { rules, isConnected, itemKind, item, sourcesById, preferServerDownloaders } = options;
  const preferServer =
    preferServerDownloaders !== undefined
      ? preferServerDownloaders
      : isConnected && rules.connectedPreference === 'server-torrents';

  if (entries.length === 0) {
    return {
      winner: null,
      winnerEvaluation: null,
      smartPickReason: '',
      evaluationsBySourceId: {},
      rankedSources: [],
      officialTargetCount: null,
      officialTargetUnit: null,
    };
  }

  const { count: officialTargetCount, unit: officialTargetUnit } = resolveOfficialTarget(
    item,
    entries,
    itemKind
  );

  // Pre-analyze health for all entries so we know maxUniqueMainUnits for ongoing fallback
  const analyzed = entries.map((entry) => ({
    entry,
    ...analyzeSourceHealth(entry, { item, itemKind, officialTargetCount }),
  }));

  const actionableSet = new Set(
    entries
      .filter((e) => e.sourceTier === 'direct' || isConnected || isServerDownloadBackend(e))
      .map((e) => e.sourceId)
  );
  const effectiveActionableIds =
    actionableSet.size > 0 ? actionableSet : new Set(entries.map((e) => e.sourceId));

  const healthySeedIds = new Set(
    entries
      .filter(
        (e) =>
          effectiveActionableIds.has(e.sourceId) &&
          (e.sourceTier === 'direct' ||
            isServerDownloadBackend(e) ||
            (e.bestRelease.seeds ?? 0) >= rules.minTorrentSeeds)
      )
      .map((e) => e.sourceId)
  );
  const candidateIds =
    healthySeedIds.size > 0 ? healthySeedIds : effectiveActionableIds;

  // Max unique main units among non-mismatch candidates (for ongoing / unknown official count)
  const nonMismatchCounts = analyzed
    .filter((a) => candidateIds.has(a.entry.sourceId) && !a.health.isSpinoffOrAnthologyMismatch)
    .map((a) => a.health.uniqueMainUnits);
  const maxUniqueMainUnits = Math.max(
    1,
    ...(nonMismatchCounts.length > 0
      ? nonMismatchCounts
      : analyzed.map((a) => a.health.uniqueMainUnits))
  );

  const evaluationsBySourceId: Record<string, SourceSmartEvaluation> = {};

  for (const { entry, health, itemClassifications, isNovelOrAnthology } of analyzed) {
    let score = 0;

    // 1. Coverage & Official Target Alignment
    if (officialTargetCount !== null && officialTargetCount > 0) {
      const clampedCoverage = Math.min(1, health.uniqueMainUnits / officialTargetCount);
      score += Math.round(clampedCoverage * 320);

      const missing = health.missingCount ?? 0;
      const overshoot = health.overshootCount ?? 0;

      // Exact / near-exact clean match bonus
      if (missing <= 1 && overshoot <= 2 && health.hasCleanNumbering) {
        score += 95;
      } else if (health.hasCleanNumbering && health.rawItemCount > 1) {
        score += 35;
      }

      // Incomplete penalty proportional to missing main chapters/books
      if (missing > 0) {
        score -= Math.round((missing / officialTargetCount) * 140);
      }

      // Overshoot / bloat penalty when raw count significantly exceeds official count
      if (overshoot > 2) {
        const overshootRatio = overshoot / officialTargetCount;
        score -= Math.min(200, Math.round(overshoot * 5 + overshootRatio * 120));
      }
      // Extra penalty when even unique numbered units overshoot official ending (e.g. bundled spinoffs)
      if (health.uniqueMainUnits > officialTargetCount + 3) {
        score -= Math.min(100, (health.uniqueMainUnits - officialTargetCount) * 4);
      }
    } else {
      // Ongoing or unknown official count: score by unique main-line units (never raw inflated count)
      const ratio = Math.min(1, health.uniqueMainUnits / maxUniqueMainUnits);
      score += Math.round(ratio * 280);
      if (
        health.uniqueMainUnits === maxUniqueMainUnits &&
        maxUniqueMainUnits > 1 &&
        !health.isSpinoffOrAnthologyMismatch
      ) {
        score += 45;
      }
      if (health.hasCleanNumbering && health.rawItemCount > 1) {
        score += 40;
      }
    }

    // 2. Universal Content-Health Penalties (duplicates, split chapters, gaps, bloat, mismatches)
    if (health.duplicateCount > 0) {
      score -= Math.min(160, health.duplicateCount * 16);
    }
    if (health.splitPartCount > 0) {
      score -= Math.min(130, health.splitPartCount * 12);
    }
    if (health.gapCount > 0) {
      score -= Math.min(120, health.gapCount * 14);
    }
    const bloatExtras = health.extraCount + health.spinoffItemCount;
    if (bloatExtras > 2 && bloatExtras / Math.max(1, health.rawItemCount) > 0.08) {
      score -= Math.min(90, bloatExtras * 6);
    }
    if (health.isSpinoffOrAnthologyMismatch) {
      score -= 320;
    }

    // 3. Format & Quality Preferences
    if (itemKind === 'audiobook') {
      if (entry.bestFormat === rules.preferredAudioFormat) score += 110;
      if (entry.bestFormat === 'M4B') score += 20;
    } else if (itemKind === 'book' || itemKind === 'series') {
      if (rules.preferredBookFormat !== 'ANY' && entry.bestFormat === rules.preferredBookFormat) {
        score += 110;
      }
      if (entry.bestFormat === 'EPUB') score += 20;
    } else if (itemKind === 'manga') {
      if (entry.bestFormat === 'CBZ') score += 50;
    }

    // 4. Connected vs Standalone Routing & Server Downloader Prioritization
    const isDownloaderBackend = isServerDownloadBackend(entry);
    if (preferServer) {
      if (entry.sourceId === 'shelfmark-server') {
        // Primary book/audiobook server downloader — always preferred over Readarr & direct sources
        score += 420;
      } else if (entry.sourceId === 'suwayomi-server') {
        // Primary manga server downloader — auto-suggested ahead of direct manga sources
        score += 420;
      } else if (entry.sourceId === 'readarr-server') {
        // Optional fallback book downloader — preferred over direct sources only when Shelfmark is absent
        score += 320;
      } else if (entry.sourceTier === 'server') {
        score += 90;
      } else {
        score += 20;
      }
    } else if (isConnected && preferServerDownloaders === undefined) {
      if (rules.connectedPreference === 'server-torrents') {
        score += entry.sourceTier === 'server' ? 90 : 20;
      } else {
        score += entry.sourceTier === 'direct' ? 90 : 20;
      }
    } else {
      // Standalone or user toggled "Prefer Server Downloaders" OFF: prefer built-in direct sources
      score += entry.sourceTier === 'direct' ? 160 : isDownloaderBackend ? 10 : 0;
    }

    // 5. Source Priority Tie-Breaker (when catalog sources map is provided)
    const srcMeta = sourcesById?.get(entry.sourceId);
    if (srcMeta) {
      score += Math.max(0, 30 - srcMeta.priority * 4);
    }

    // 6. Seeds / VPN Quality Bonus
    if (entry.bestRelease.vpnProtected) score += 12;
    if (entry.bestRelease.seeds) {
      score += Math.min(30, Math.round(entry.bestRelease.seeds / 10));
    }

    const { reasonBadges, warnings } = buildDiagnostics(
      entry,
      health,
      officialTargetCount,
      officialTargetUnit,
      isNovelOrAnthology
    );

    if (entry.sourceId === 'shelfmark-server' || entry.sourceId === 'suwayomi-server') {
      reasonBadges.unshift({ label: 'Server Download · Offloaded', tone: 'positive' });
    } else if (entry.sourceId === 'readarr-server') {
      reasonBadges.unshift({ label: 'Server Download · Optional', tone: 'neutral' });
    }

    evaluationsBySourceId[entry.sourceId] = {
      sourceId: entry.sourceId,
      score,
      isActionable: effectiveActionableIds.has(entry.sourceId),
      isHealthySeeds: healthySeedIds.has(entry.sourceId),
      health,
      reasonBadges,
      warnings,
      itemClassifications,
    };
  }

  // Sort all sources by score (actionable & healthy first for winner selection)
  const rankedSources = [...entries].sort((a, b) => {
    const ea = evaluationsBySourceId[a.sourceId];
    const eb = evaluationsBySourceId[b.sourceId];
    if (eb.score !== ea.score) return eb.score - ea.score;
    return a.latencyMs - b.latencyMs;
  });

  const winner =
    rankedSources.find((e) => candidateIds.has(e.sourceId)) ?? rankedSources[0] ?? null;
  const winnerEvaluation = winner ? evaluationsBySourceId[winner.sourceId] : null;

  let smartPickReason = '';
  if (winner && winnerEvaluation) {
    const parts: string[] = [];
    const positiveBadges = winnerEvaluation.reasonBadges
      .filter((b) => b.tone === 'positive')
      .map((b) => b.label);

    if (positiveBadges.length > 0) {
      parts.push(...positiveBadges.slice(0, 2));
    } else if (winnerEvaluation.health.uniqueMainUnits > 1) {
      const unitShort = formatUnitPlural(
        winner.unit,
        winnerEvaluation.health.uniqueMainUnits
      );
      parts.push(`${winnerEvaluation.health.uniqueMainUnits} ${unitShort}`);
    }

    if (winner.sourceTier === 'direct') {
      parts.push(`Direct ${winner.bestFormat}`);
    } else {
      parts.push(winner.bestFormat);
      if (winner.bestRelease.seeds !== undefined) {
        parts.push(`${winner.bestRelease.seeds} Seeds`);
      }
      if (winner.bestRelease.vpnProtected) {
        parts.push('VPN');
      }
    }

    smartPickReason = `${winner.sourceName} (${parts.join(' · ')})`;
  }

  return {
    winner,
    winnerEvaluation,
    smartPickReason,
    evaluationsBySourceId,
    rankedSources,
    officialTargetCount,
    officialTargetUnit,
  };
}

export interface DiscoverSmartPickEvaluation {
  bestRelease: SourceReleaseOption;
  bestSourceId: string;
  allOptions: SourceReleaseOption[];
  visibleBreakdowns: SourceCoverageBreakdown[];
  routedTarget: QueueOrigin;
  requiresServerConnect: boolean;
  reasonSummary: string;
  smartPickResult: SmartPickResult;
}

/**
 * Shared Smart Pick adapter for Stage 1 / DiscoverScreen cards.
 * Eliminates duplicated scoring logic by delegating directly to `evaluateResolvedSources`.
 */
export function evaluateDiscoverItemSmartPick(
  item: DiscoverItem,
  sourcesById: Map<string, SearchSource>,
  isConnected: boolean,
  rules: SmartRoutingRules,
  preferServerDownloaders?: boolean
): DiscoverSmartPickEvaluation | null {
  const baseReleases: SourceReleaseOption[] =
    item.releases && item.releases.length > 0
      ? item.releases
      : [
          {
            id: `fallback-${item.id}`,
            sourceId: item.sourceId,
            sourceName: item.sourceName,
            sourceTier: item.sourceTier,
            format: item.format,
            sizeLabel: item.sizeLabel,
            sizeMb: item.sizeMb,
            durationLabel: item.durationLabel,
            seeds: item.sourceTier === 'server' ? item.seeds : undefined,
            isDirect: item.sourceTier === 'direct',
            vpnProtected: item.sourceTier === 'server',
          },
        ];

  const visibleOptions = baseReleases.filter((rel) => {
    const src = sourcesById.get(rel.sourceId);
    if (!src) return true;
    if (rel.sourceTier === 'direct') return src.enabled;
    return isConnected ? src.enabled : true;
  });

  if (visibleOptions.length === 0) return null;

  const rawBreakdowns: SourceCoverageBreakdown[] =
    item.sourceBreakdowns && item.sourceBreakdowns.length > 0
      ? item.sourceBreakdowns
      : [
          {
            sourceId: item.sourceId,
            sourceName: item.sourceName,
            sourceTier: item.sourceTier,
            protocolBadge: item.sourceTier === 'server' ? 'VPN Torrent' : 'Direct',
            itemCount: 1,
            unit: item.kind === 'manga' ? 'chapters' : 'books',
            coverageLabel:
              item.kind === 'manga'
                ? 'Live Chapters'
                : item.kind === 'audiobook'
                  ? '1 Audiobook'
                  : '1 Book',
            bestFormat: item.format,
            items: [
              {
                id: item.id,
                title: item.title,
                format: item.format,
                sizeLabel: item.sizeLabel,
                sizeMb: item.sizeMb,
                durationLabel: item.durationLabel,
                release: visibleOptions[0],
                discoverItem: item,
              },
            ],
            mangadexMangaId: item.mangadexMangaId,
            chaptersLoaded: !item.mangadexMangaId,
          },
        ];

  const visibleBreakdowns = rawBreakdowns.filter((bd) => {
    const src = sourcesById.get(bd.sourceId);
    if (!src) return true;
    if (bd.sourceTier === 'direct') return src.enabled;
    return isConnected ? src.enabled : true;
  });

  const breakdownBySource = new Map(visibleBreakdowns.map((bd) => [bd.sourceId, bd]));

  // Build synthetic ResolvedSourceEntry per visible release so we use ONE unified scorer
  const syntheticEntries: ResolvedSourceEntry[] = visibleOptions.map((rel, idx) => {
    const bd = breakdownBySource.get(rel.sourceId);
    return {
      sourceId: rel.sourceId,
      sourceName: rel.sourceName,
      sourceTier: rel.sourceTier,
      protocolBadge: bd?.protocolBadge ?? (rel.sourceTier === 'server' ? 'VPN Torrent' : 'Direct'),
      itemCount: bd?.itemCount ?? 1,
      unit: bd?.unit ?? (item.kind === 'manga' ? 'chapters' : 'books'),
      rangeSummary: bd?.rangeSummary,
      coverageLabel: bd?.coverageLabel ?? '1 Release',
      bestFormat: rel.format,
      items: bd?.items ?? [],
      bestRelease: rel,
      mangadexMangaId: bd?.mangadexMangaId,
      chaptersLoaded: bd?.chaptersLoaded ?? true,
      latencyMs: idx,
    };
  });

  const smartPickResult = evaluateResolvedSources(syntheticEntries, {
    rules,
    isConnected,
    itemKind: item.kind,
    item,
    sourcesById,
    preferServerDownloaders,
  });

  const bestEntry = smartPickResult.winner ?? syntheticEntries[0];
  const bestRelease = bestEntry.bestRelease;
  const actionableDirect = visibleOptions.filter((r) => r.sourceTier === 'direct');
  const requiresServerConnect =
    !isConnected && !hasAnyConnectedDownloader() && actionableDirect.length === 0;
  const routedTarget: QueueOrigin =
    bestRelease.sourceTier === 'server' ? 'server' : 'device';

  const sortedAll = smartPickResult.rankedSources.map((e) => e.bestRelease);

  return {
    bestRelease,
    bestSourceId: bestRelease.sourceId,
    allOptions: sortedAll,
    visibleBreakdowns,
    routedTarget,
    requiresServerConnect,
    reasonSummary: smartPickResult.smartPickReason || bestRelease.sourceName,
    smartPickResult,
  };
}
