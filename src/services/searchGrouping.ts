import {
  CoverageUnit,
  DiscoverItem,
  FileFormat,
  SourceCoverageBreakdown,
  SourceCoverageItem,
  SourceReleaseOption,
} from '../types/nocturne';

const SUPPORTED_FORMATS = new Set<FileFormat>(['EPUB', 'PDF', 'CBZ', 'CBR', 'MP3', 'M4B']);

const JUNK_TITLE_RE =
  /\b(summary of|study guide|cliff\s*notes|sparknotes|book\s*summary|analysis of|workbook|companion guide|fan\s*edit|bootleg|live at|concert)\b/i;

const GENERIC_AUTHORS = new Set([
  '',
  'unknown',
  'unknown author',
  'anonymous',
  'various',
  'various authors',
  'internet archive',
  'librivox',
  'librivox volunteer',
  'mangadex',
  'prowlarr indexer',
  'prowlarr torznab',
  'standard ebooks',
  'project gutenberg',
]);

const QUERY_STOP_WORDS = new Set([
  'the',
  'of',
  'and',
  'a',
  'an',
  'in',
  'to',
  'for',
  'on',
  'at',
  'by',
  'is',
  'it',
  'no',
  'wa',
  'ga',
]);

const ROMAN_MAP: Record<string, number> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
  x: 10,
  xi: 11,
  xii: 12,
  xiii: 13,
  xiv: 14,
  xv: 15,
  xvi: 16,
  xvii: 17,
  xviii: 18,
  xix: 19,
  xx: 20,
};

const WORD_NUM_MAP: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

export interface ParsedTitleInfo {
  cleanTitle: string;
  seriesTitle: string;
  seriesKey: string;
  number?: number;
  rangeEnd?: number;
  unitHint?: CoverageUnit;
  numberLabel?: string;
}

function parseNumericToken(raw: string): number | undefined {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }
  if (trimmed in ROMAN_MAP) return ROMAN_MAP[trimmed];
  if (trimmed in WORD_NUM_MAP) return WORD_NUM_MAP[trimmed];
  return undefined;
}

/**
 * Strips format/release noise tags like [EPUB], (Unabridged), HD, Official, etc.
 */
export function stripTitleNoise(rawTitle: string): string {
  let cleaned = rawTitle
    .replace(/\u2013|\u2014/g, '-')
    .replace(
      /\s*[\[(]\s*(?:epub|pdf|mobi|azw3?|cbz|cbr|mp3|m4b|flac|hd|hq|official|unabridged|abridged|complete|omnibus|illustrated|annotated|retail|digital|kindle(?:\s+edition)?|audiobook|audio\s*book|ebook|e-book|english|en|eng|manga|light\s*novel|web\s*novel|scanlation|v\d+(?:\.\d+)?)\s*[\])]/gi,
      ' '
    )
    .replace(
      /\b(?:epub|pdf|cbz|cbr|m4b|mp3|unabridged|hd|official\s+translation)\b(?=\s*$|\s*[-–|])/gi,
      ' '
    )
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-:|–]+|[\s\-:|–]+$/g, '')
    .trim();

  if (!cleaned) {
    cleaned = rawTitle.trim();
  }
  return cleaned;
}

export function normalizeKey(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Parses a raw title + optional explicit series metadata into canonical seriesKey,
 * clean display title, and extracted book/volume/chapter numbering.
 */
export function parseSeriesTitle(
  rawTitle: string,
  explicitSeriesName?: string,
  explicitNumber?: number
): ParsedTitleInfo {
  const cleanTitle = stripTitleNoise(rawTitle);
  let working = cleanTitle;
  let number: number | undefined = explicitNumber;
  let rangeEnd: number | undefined;
  let unitHint: CoverageUnit | undefined;
  let numberLabel: string | undefined;

  // 1. Check chapter range e.g. "Ch. 1-142", "Chapters 1–185"
  const chapterRangeRe =
    /(?:^|[\s,(:\[-])(?:ch(?:apters?|s?)?\.?)\s*(\d+(?:\.\d+)?)\s*[-–~to]+\s*(\d+(?:\.\d+)?)\s*[\])]?/i;
  const chRangeMatch = working.match(chapterRangeRe);
  if (chRangeMatch) {
    number = parseNumericToken(chRangeMatch[1]);
    rangeEnd = parseNumericToken(chRangeMatch[2]);
    unitHint = 'chapters';
    numberLabel = `Ch. ${chRangeMatch[1]}–${chRangeMatch[2]}`;
    working = working.replace(chapterRangeRe, ' ');
  }

  // 2. Check explicit Book / Volume / Vol. / Part / Chapter / Tome / #N tokens
  if (number === undefined) {
    const patterns: Array<{
      re: RegExp;
      unit: CoverageUnit;
      prefix: string;
    }> = [
      {
        re: /(?:^|[\s,(:\[-])(?:books?|bk\.?)\s*(\d+(?:\.\d+)?|[ivx]{1,4}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b\s*[\])]?/i,
        unit: 'books',
        prefix: 'Book',
      },
      {
        re: /(?:^|[\s,(:\[-])(?:vol(?:ume)?s?\.?|tome)\s*(\d+(?:\.\d+)?|[ivx]{1,4})\b\s*[\])]?/i,
        unit: 'volumes',
        prefix: 'Vol.',
      },
      {
        re: /(?:^|[\s,(:\[-])(?:ch(?:apter)?\.?)\s*(\d+(?:\.\d+)?)\b\s*[\])]?/i,
        unit: 'chapters',
        prefix: 'Ch.',
      },
      {
        re: /(?:^|[\s,(:\[-])(?:part|pt\.?)\s*(\d+(?:\.\d+)?|[ivx]{1,4}|one|two|three|four|five|six)\b\s*[\])]?/i,
        unit: 'books',
        prefix: 'Part',
      },
      {
        re: /(?:^|[\s,(:\[-])#\s*(\d+(?:\.\d+)?)\b\s*[\])]?/i,
        unit: 'books',
        prefix: '#',
      },
    ];

    for (const pat of patterns) {
      const m = working.match(pat.re);
      if (m) {
        const parsed = parseNumericToken(m[1]);
        if (parsed !== undefined) {
          number = parsed;
          unitHint = pat.unit;
          numberLabel = `${pat.prefix} ${parsed}`;
          working = working.replace(pat.re, ' ');
          break;
        }
      }
    }
  }

  // Clean up leftover punctuation & empty parentheses/brackets after stripping number tokens
  working = working
    .replace(/\(\s*\)|\[\s*\]/g, ' ')
    .replace(/\s*[,:\-–|]+\s*$/g, '')
    .replace(/^\s*[,:\-–|]+\s*/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // Handle "Series Name: Subtitle" when a book number was extracted (e.g. "The Expanse: Leviathan Wakes (Book 1)")
  // or when explicitSeriesName is provided.
  let seriesTitle = explicitSeriesName?.trim()
    ? stripTitleNoise(explicitSeriesName)
    : working || cleanTitle;

  if (!explicitSeriesName && number !== undefined && seriesTitle.includes(':')) {
    const [left] = seriesTitle.split(':', 2);
    if (left.trim().length >= 3) {
      seriesTitle = left.trim();
    }
  }

  // Handle "Title - Subtitle" when number was extracted and left side is meaningful
  if (!explicitSeriesName && number !== undefined && /\s-\s/.test(seriesTitle)) {
    const [left] = seriesTitle.split(/\s-\s/, 2);
    if (left.trim().length >= 3) {
      seriesTitle = left.trim();
    }
  }

  const seriesKey = normalizeKey(seriesTitle) || normalizeKey(cleanTitle);

  return {
    cleanTitle,
    seriesTitle: seriesTitle || cleanTitle,
    seriesKey,
    number,
    rangeEnd,
    unitHint,
    numberLabel,
  };
}

/**
 * Formats an array of positive numbers into compact range notation:
 * [1, 2, 3, 4, 5, 6] => "Books 1–6"
 * [1, 2, 4, 5] => "Books 1, 2, 4, 5"
 * [1, 2, 3, 5, 6, 7] => "Books 1–3, 5–7"
 */
export function formatNumberRanges(numbers: number[], unit: CoverageUnit): string | undefined {
  const unique = Array.from(new Set(numbers.filter((n) => Number.isFinite(n) && n > 0))).sort(
    (a, b) => a - b
  );
  if (unique.length === 0) return undefined;

  const prefix =
    unit === 'chapters'
      ? 'Ch.'
      : unit === 'volumes'
        ? unique.length === 1
          ? 'Vol.'
          : 'Vols.'
        : unique.length === 1
          ? 'Book'
          : 'Books';

  // Only collapse into dash ranges for consecutive integer runs of length >= 3 (or 2+ for chapters)
  const minRunForDash = unit === 'chapters' ? 2 : 3;
  const parts: string[] = [];
  let i = 0;
  while (i < unique.length) {
    let j = i;
    while (
      j + 1 < unique.length &&
      Number.isInteger(unique[j]) &&
      Number.isInteger(unique[j + 1]) &&
      unique[j + 1] === unique[j] + 1
    ) {
      j += 1;
    }
    const runLen = j - i + 1;
    if (runLen >= minRunForDash) {
      parts.push(`${unique[i]}–${unique[j]}`);
    } else {
      for (let k = i; k <= j; k += 1) {
        parts.push(String(unique[k]));
      }
    }
    i = j + 1;
  }

  return `${prefix} ${parts.join(', ')}`;
}

/**
 * Scores a cover URL so cross-source merging always picks the highest-quality valid cover.
 */
export function scoreCoverUrl(url?: string): number {
  if (!url) return 0;
  const trimmed = url.trim();
  if (!trimmed) return 0;
  if (trimmed.startsWith('data:image/')) return 88;
  if (!/^https?:\/\//i.test(trimmed)) return 0;

  const lower = trimmed.toLowerCase();
  if (lower.includes('placeholder') || lower.includes('no-cover') || lower.includes('default_cover')) {
    return 10;
  }
  if (lower.includes('uploads.mangadex.org/covers/')) return 100;
  if (lower.includes('covers.openlibrary.org/b/id/')) return 95;
  if (lower.includes('standardebooks.org/')) return 92;
  if (lower.includes('gutenberg.org/')) return 86;
  if (lower.includes('covers.openlibrary.org/b/')) return 82;
  if (lower.includes('archive.org/services/img/')) return 72;
  return 65;
}

export function pickBestCoverUrl(urls: Array<string | undefined>): string | undefined {
  let best: string | undefined;
  let bestScore = 0;
  for (const u of urls) {
    const score = scoreCoverUrl(u);
    if (score > bestScore) {
      bestScore = score;
      best = u?.trim();
    }
  }
  return best;
}

function inferProtocolBadge(
  item: DiscoverItem,
  rel?: SourceReleaseOption
): SourceCoverageBreakdown['protocolBadge'] {
  const tier = rel?.sourceTier ?? item.sourceTier;
  const name = (rel?.sourceName ?? item.sourceName).toLowerCase();
  const note = (rel?.qualityNote ?? '').toLowerCase();
  if (tier === 'server') {
    if (rel?.vpnProtected || name.includes('prowlarr') || note.includes('torznab')) {
      return 'VPN Torrent';
    }
    return 'Home Server';
  }
  if (name.includes('opds') || note.includes('opds')) {
    return 'OPDS';
  }
  return 'Direct';
}

function formatPriority(fmt: FileFormat): number {
  switch (fmt) {
    case 'EPUB':
      return 6;
    case 'CBZ':
      return 6;
    case 'M4B':
      return 6;
    case 'MP3':
      return 4;
    case 'PDF':
      return 3;
    case 'CBR':
      return 3;
    default:
      return 1;
  }
}

function pluralizeUnit(count: number, unit: CoverageUnit, isAudio: boolean): string {
  if (unit === 'chapters') return `${count} ${count === 1 ? 'Chapter' : 'Chapters'}`;
  if (unit === 'volumes') return `${count} ${count === 1 ? 'Volume' : 'Volumes'}`;
  if (isAudio) return `${count} ${count === 1 ? 'Audiobook' : 'Audiobooks'}`;
  return `${count} ${count === 1 ? 'Book' : 'Books'}`;
}

function getSignificantQueryWords(normQ: string): string[] {
  const words = normQ.split(' ').filter((w) => w.length > 0);
  const sig = words.filter((w) => w.length > 1 && !QUERY_STOP_WORDS.has(w));
  return sig.length > 0 ? sig : words;
}

/**
 * Pure query-match score (independent of metadata/source bonuses) so exact & relevant
 * title matches ALWAYS outrank unrelated multi-book noise, and irrelevant junk can be filtered.
 */
export function computeQueryMatchScore(
  item: Pick<DiscoverItem, 'title' | 'seriesKey' | 'author'>,
  query: string
): number {
  const normQ = normalizeKey(query);
  if (!normQ) return 100;

  const normTitle = normalizeKey(item.title);
  const normSeries = item.seriesKey || normTitle;
  const normAuthor = normalizeKey(item.author);

  let score = 0;

  if (normSeries === normQ || normTitle === normQ) {
    score = 1000;
  } else if (normSeries.startsWith(`${normQ} `) || normTitle.startsWith(`${normQ} `)) {
    score = 760;
  } else if (normSeries.startsWith(normQ) || normTitle.startsWith(normQ)) {
    score = 680;
  } else if (
    ` ${normSeries} `.includes(` ${normQ} `) ||
    ` ${normTitle} `.includes(` ${normQ} `)
  ) {
    score = 520;
  } else if (normSeries.includes(normQ) || normTitle.includes(normQ)) {
    score = 420;
  } else {
    const qWords = getSignificantQueryWords(normQ);
    const titleWords = new Set(`${normSeries} ${normTitle}`.split(' ').filter(Boolean));
    const exactWordHits = qWords.filter((w) => titleWords.has(w)).length;
    const prefixWordHits = qWords.filter((w) => {
      if (titleWords.has(w)) return true;
      for (const tw of titleWords) {
        if (w.length >= 3 && (tw.startsWith(w) || w.startsWith(tw))) return true;
      }
      return false;
    }).length;

    if (qWords.length > 0) {
      if (exactWordHits === qWords.length) {
        score = 380;
      } else if (prefixWordHits === qWords.length) {
        score = 300;
      } else if (exactWordHits > 0 || prefixWordHits > 0) {
        const ratio = Math.max(exactWordHits, prefixWordHits * 0.85) / qWords.length;
        // Require at least half of significant query words to match for multi-word queries
        if (qWords.length === 1 || ratio >= 0.5) {
          score = Math.round(ratio * 240);
        }
      }
    }
  }

  if (normAuthor && !GENERIC_AUTHORS.has(normAuthor)) {
    if (normAuthor === normQ) {
      score = Math.max(score, 480);
    } else if (normAuthor.includes(normQ)) {
      score = Math.max(score, 320);
    } else {
      const qWords = getSignificantQueryWords(normQ);
      const authorWords = new Set(normAuthor.split(' ').filter(Boolean));
      if (qWords.length > 0 && qWords.every((w) => authorWords.has(w))) {
        score = Math.max(score, 300);
      }
    }
  }

  return score;
}

function scoreGroupedRelevance(item: DiscoverItem, query: string): number {
  const normQ = normalizeKey(query);
  let score = normQ ? computeQueryMatchScore(item, query) : 0;

  if (normQ && JUNK_TITLE_RE.test(item.title) && !JUNK_TITLE_RE.test(query)) {
    score -= 400;
  }

  // Tie-breaker bonuses (strictly capped below query-match tiers so noise never beats real matches)
  const sourceCount = item.sourceBreakdowns?.length ?? 1;
  score += Math.min(60, (sourceCount - 1) * 25);
  const bestCount = item.bestItemCount ?? 1;
  if (bestCount > 1) {
    score += Math.min(40, bestCount * 4);
  }

  if (item.coverImageUrl) score += 24;
  if (item.author && !GENERIC_AUTHORS.has(normalizeKey(item.author))) score += 12;
  if (item.year > 0) score += 4;
  score += formatPriority(item.format) * 3;

  return score;
}

interface RawEntry {
  item: DiscoverItem;
  parsed: ParsedTitleInfo;
  normAuthor: string;
}

interface SeriesGroupAccumulator {
  groupKey: string;
  seriesKey: string;
  mediaBucket: 'manga' | 'audiobook' | 'book';
  entries: RawEntry[];
  canonicalAuthors: Set<string>;
}

function getMediaBucket(item: DiscoverItem): 'manga' | 'audiobook' | 'book' {
  if (item.kind === 'manga' || item.format === 'CBZ' || item.format === 'CBR') return 'manga';
  if (item.kind === 'audiobook' || item.format === 'M4B' || item.format === 'MP3') return 'audiobook';
  return 'book';
}

/**
 * Normalizes, groups multi-book/volume series, deduplicates across sources,
 * inherits the best cover art, and builds per-source coverage breakdowns.
 */
export function groupAndMergeSearchResults(
  buckets: DiscoverItem[][],
  query = ''
): DiscoverItem[] {
  // 1. Interleave buckets round-robin so source ordering stays balanced
  const interleaved: DiscoverItem[] = [];
  const maxLen = buckets.reduce((acc, b) => Math.max(acc, b.length), 0);
  for (let i = 0; i < maxLen; i += 1) {
    for (const bucket of buckets) {
      if (i < bucket.length) {
        const item = bucket[i];
        if (SUPPORTED_FORMATS.has(item.format)) {
          interleaved.push(item);
        }
      }
    }
  }

  if (interleaved.length === 0) return [];

  // 2. Parse each item into canonical series metadata
  const rawEntries: RawEntry[] = interleaved.map((item) => {
    const parsed = parseSeriesTitle(item.title, item.seriesName, item.seriesNumber);
    const normAuthor = normalizeKey(item.author);
    return { item, parsed, normAuthor };
  });

  // 3. Primary grouping by (mediaBucket + seriesKey) or explicit mangadexMangaId
  const groupsByKey = new Map<string, SeriesGroupAccumulator>();
  const groupsList: SeriesGroupAccumulator[] = [];

  for (const entry of rawEntries) {
    const mediaBucket = getMediaBucket(entry.item);
    const mdKey = entry.item.mangadexMangaId ? `md::${entry.item.mangadexMangaId}` : null;
    const primaryKey = `${mediaBucket}::${entry.parsed.seriesKey}`;

    let group = (mdKey && groupsByKey.get(mdKey)) || groupsByKey.get(primaryKey);

    if (!group) {
      group = {
        groupKey: primaryKey,
        seriesKey: entry.parsed.seriesKey,
        mediaBucket,
        entries: [],
        canonicalAuthors: new Set<string>(),
      };
      groupsByKey.set(primaryKey, group);
      if (mdKey) groupsByKey.set(mdKey, group);
      groupsList.push(group);
    }

    group.entries.push(entry);
    if (entry.normAuthor && !GENERIC_AUTHORS.has(entry.normAuthor)) {
      group.canonicalAuthors.add(entry.normAuthor);
    }
  }

  // 4. Secondary same-author franchise merge (e.g. "Dune", "Dune Messiah", "Children of Dune" by Frank Herbert)
  // Sort candidate base groups shortest seriesKey first so "dune" is the parent of "dune messiah" / "children of dune".
  const sortedByKeyLen = [...groupsList].sort((a, b) => a.seriesKey.length - b.seriesKey.length);
  const mergedInto = new Map<SeriesGroupAccumulator, SeriesGroupAccumulator>();

  const resolveRoot = (g: SeriesGroupAccumulator): SeriesGroupAccumulator => {
    let curr = g;
    while (mergedInto.has(curr)) {
      curr = mergedInto.get(curr)!;
    }
    return curr;
  };

  for (let i = 0; i < sortedByKeyLen.length; i += 1) {
    const base = resolveRoot(sortedByKeyLen[i]);
    // Never smash distinct manga titles together by prefix (e.g. "Berserk" vs "Berserk of Gluttony")
    if (base.mediaBucket === 'manga') continue;
    if (base.seriesKey.length < 4 || base.canonicalAuthors.size === 0) continue;

    for (let j = i + 1; j < sortedByKeyLen.length; j += 1) {
      const candidate = resolveRoot(sortedByKeyLen[j]);
      if (candidate === base || candidate.mediaBucket !== base.mediaBucket) continue;
      if (candidate.canonicalAuthors.size === 0) continue;

      // Require matching author
      let sharedAuthor = false;
      for (const a of candidate.canonicalAuthors) {
        if (base.canonicalAuthors.has(a)) {
          sharedAuthor = true;
          break;
        }
      }
      if (!sharedAuthor) continue;

      const cKey = candidate.seriesKey;
      const bKey = base.seriesKey;
      const isFranchiseChild =
        cKey.startsWith(`${bKey} `) || cKey.endsWith(` of ${bKey}`);

      if (isFranchiseChild) {
        base.entries.push(...candidate.entries);
        for (const a of candidate.canonicalAuthors) base.canonicalAuthors.add(a);
        mergedInto.set(candidate, base);
      }
    }
  }

  const finalGroups = groupsList.filter((g) => !mergedInto.has(g));

  // 5. Materialize each group into ONE unified DiscoverItem with per-source coverage breakdowns
  const results: DiscoverItem[] = finalGroups.map((group) => {
    const { entries, mediaBucket, seriesKey } = group;

    // Pick best cover across ALL matched entries & sources
    const bestCover = pickBestCoverUrl(entries.map((e) => e.item.coverImageUrl));

    // Pick best author (prefer non-generic author with most occurrences)
    const authorCounts = new Map<string, { display: string; count: number }>();
    for (const e of entries) {
      const norm = e.normAuthor;
      if (!norm || GENERIC_AUTHORS.has(norm)) continue;
      const existing = authorCounts.get(norm);
      if (existing) existing.count += 1;
      else authorCounts.set(norm, { display: e.item.author, count: 1 });
    }
    const bestAuthor =
      Array.from(authorCounts.values()).sort((a, b) => b.count - a.count)[0]?.display ||
      entries[0].item.author ||
      'Unknown Author';

    // Pick canonical display title (prefer explicit seriesTitle or shortest clean title)
    const explicitSeriesEntry = entries.find((e) => Boolean(e.item.seriesName));
    const exactBaseEntry = entries.find((e) => normalizeKey(e.parsed.cleanTitle) === seriesKey);
    const canonicalTitle =
      explicitSeriesEntry?.item.seriesName?.trim() ||
      exactBaseEntry?.parsed.cleanTitle ||
      entries
        .map((e) => e.parsed.seriesTitle)
        .filter(Boolean)
        .sort((a, b) => a.length - b.length)[0] ||
      entries[0].parsed.cleanTitle;

    // Build per-source breakdowns
    const entriesBySource = new Map<string, RawEntry[]>();
    for (const e of entries) {
      const sKey = e.item.sourceId || e.item.sourceName;
      const list = entriesBySource.get(sKey);
      if (list) list.push(e);
      else entriesBySource.set(sKey, [e]);
    }

    const sourceBreakdowns: SourceCoverageBreakdown[] = [];
    const allReleases: SourceReleaseOption[] = [];
    const seenReleaseKeys = new Set<string>();

    for (const [sourceId, srcEntries] of entriesBySource.entries()) {
      const firstItem = srcEntries[0].item;
      // Deduplicate books/volumes within the same source (e.g. EPUB + PDF of same title = 1 book)
      const itemMap = new Map<string, SourceCoverageItem>();

      for (const e of srcEntries) {
        const primaryRel: SourceReleaseOption =
          e.item.releases[0] ?? {
            id: `rel-${e.item.id}`,
            sourceId: e.item.sourceId,
            sourceName: e.item.sourceName,
            sourceTier: e.item.sourceTier,
            format: e.item.format,
            sizeLabel: e.item.sizeLabel,
            sizeMb: e.item.sizeMb,
            durationLabel: e.item.durationLabel,
            isDirect: e.item.sourceTier === 'direct',
            vpnProtected: e.item.sourceTier === 'server',
            downloadUrl: e.item.downloadUrl,
          };

        // Collect all releases into card-level releases pool
        const rels = e.item.releases.length > 0 ? e.item.releases : [primaryRel];
        for (const r of rels) {
          const rk = `${r.sourceId}:${r.format}:${r.downloadUrl ?? r.mangadexChapterId ?? r.id}`;
          if (!seenReleaseKeys.has(rk)) {
            seenReleaseKeys.add(rk);
            allReleases.push(r);
          }
        }

        const itemDedupeKey =
          e.parsed.number !== undefined
            ? `num:${e.parsed.number}`
            : `title:${normalizeKey(e.parsed.cleanTitle)}`;

        const existingCov = itemMap.get(itemDedupeKey);
        if (
          !existingCov ||
          formatPriority(primaryRel.format) > formatPriority(existingCov.format)
        ) {
          itemMap.set(itemDedupeKey, {
            id: e.item.id,
            title: e.parsed.cleanTitle,
            number: e.parsed.number,
            numberLabel: e.parsed.numberLabel,
            format: primaryRel.format,
            sizeLabel: primaryRel.sizeLabel,
            sizeMb: primaryRel.sizeMb,
            durationLabel: primaryRel.durationLabel ?? e.item.durationLabel,
            release: primaryRel,
            discoverItem: {
              ...e.item,
              coverImageUrl: e.item.coverImageUrl || bestCover,
            },
          });
        }
      }

      const covItems = Array.from(itemMap.values()).sort((a, b) => {
        if (a.number !== undefined && b.number !== undefined) return a.number - b.number;
        if (a.number !== undefined) return -1;
        if (b.number !== undefined) return 1;
        return a.title.localeCompare(b.title);
      });

      const hasVolumes = srcEntries.some((e) => e.parsed.unitHint === 'volumes');
      const unit: CoverageUnit =
        mediaBucket === 'manga' ? 'chapters' : hasVolumes ? 'volumes' : 'books';

      // Determine count & range summary
      const extractedNumbers = covItems
        .map((ci) => ci.number)
        .filter((n): n is number => n !== undefined);

      // Check if an entry already reported a chapter range like "Ch. 1-142" or volumeCount
      const maxRangeEnd = srcEntries.reduce(
        (acc, e) => Math.max(acc, e.parsed.rangeEnd ?? 0, e.item.volumeCount ?? 0),
        0
      );

      const itemCount =
        mediaBucket === 'manga' && maxRangeEnd > covItems.length
          ? maxRangeEnd
          : covItems.length;

      let rangeSummary = formatNumberRanges(extractedNumbers, unit);
      if (!rangeSummary && mediaBucket === 'manga' && maxRangeEnd > 1) {
        rangeSummary = `Ch. 1–${maxRangeEnd}`;
      }

      const isAudio = mediaBucket === 'audiobook';
      const mangadexId = srcEntries.find((e) => e.item.mangadexMangaId)?.item.mangadexMangaId;

      let coverageLabel: string;
      if (mediaBucket === 'manga' && mangadexId && itemCount <= 1 && !rangeSummary) {
        coverageLabel = 'Live Chapters (Tap to load)';
      } else {
        const countText = pluralizeUnit(itemCount, unit, isAudio);
        coverageLabel = rangeSummary ? `${countText} (${rangeSummary})` : countText;
      }

      const bestFormat = covItems
        .map((c) => c.format)
        .sort((a, b) => formatPriority(b) - formatPriority(a))[0] ?? firstItem.format;

      sourceBreakdowns.push({
        sourceId,
        sourceName: firstItem.sourceName,
        sourceTier: firstItem.sourceTier,
        protocolBadge: inferProtocolBadge(firstItem, covItems[0]?.release),
        itemCount,
        unit,
        rangeSummary,
        coverageLabel,
        bestFormat,
        items: covItems,
        mangadexMangaId: mangadexId,
        chaptersLoaded: Boolean(!mangadexId),
      });
    }

    // Sort source breakdowns by completeness (most books/chapters first), then format preference
    sourceBreakdowns.sort((a, b) => {
      if (b.itemCount !== a.itemCount) return b.itemCount - a.itemCount;
      return formatPriority(b.bestFormat) - formatPriority(a.bestFormat);
    });

    const bestSource = sourceBreakdowns[0];
    const bestItemCount = bestSource?.itemCount ?? 1;
    const countUnit: CoverageUnit = bestSource?.unit ?? (mediaBucket === 'manga' ? 'chapters' : 'books');

    // Determine if this unified card represents a multi-entry Series
    const distinctTitlesCount = new Set(entries.map((e) => normalizeKey(e.parsed.cleanTitle))).size;
    const isSeriesGroup =
      bestItemCount > 1 ||
      distinctTitlesCount > 1 ||
      entries.some((e) => e.item.kind === 'series' || (e.item.volumeCount ?? 0) > 1);

    const totalCountLabel =
      mediaBucket === 'manga' && bestSource?.mangadexMangaId && bestItemCount <= 1
        ? 'Manga Series'
        : isSeriesGroup || bestItemCount > 1
          ? pluralizeUnit(bestItemCount, countUnit, mediaBucket === 'audiobook')
          : undefined;

    // Pick richest synopsis & earliest valid publication year
    const bestSynopsis =
      entries
        .map((e) => e.item.synopsis)
        .filter((s) => Boolean(s && s.trim()))
        .sort((a, b) => b.length - a.length)[0] || entries[0].item.synopsis;

    const validYears = entries.map((e) => e.item.year).filter((y) => y > 0);
    const earliestYear = validYears.length > 0 ? Math.min(...validYears) : 0;

    const mangadexMangaId = entries.find((e) => e.item.mangadexMangaId)?.item.mangadexMangaId;
    const foreignBookId = entries.find((e) => e.item.foreignBookId)?.item.foreignBookId;
    const firstWithDownload = entries.find((e) => Boolean(e.item.downloadUrl))?.item;
    const primaryItem = entries[0].item;

    const unifiedKind: DiscoverItem['kind'] =
      mediaBucket === 'manga'
        ? 'manga'
        : mediaBucket === 'audiobook'
          ? 'audiobook'
          : isSeriesGroup
            ? 'series'
            : primaryItem.kind;

    const unifiedId =
      entries.length === 1
        ? primaryItem.id
        : `grp-${mediaBucket}-${seriesKey.replace(/\s+/g, '-').slice(0, 48)}`;

    return {
      ...primaryItem,
      id: unifiedId,
      title: canonicalTitle,
      author: bestAuthor,
      kind: unifiedKind,
      format: bestSource?.bestFormat ?? primaryItem.format,
      sourceId: bestSource?.sourceId ?? primaryItem.sourceId,
      sourceName: bestSource?.sourceName ?? primaryItem.sourceName,
      sourceTier: bestSource?.sourceTier ?? primaryItem.sourceTier,
      sourcesCount: sourceBreakdowns.length,
      coverImageUrl: bestCover,
      downloadUrl: firstWithDownload?.downloadUrl ?? primaryItem.downloadUrl,
      mangadexMangaId,
      foreignBookId,
      synopsis: bestSynopsis,
      volumeCount: bestItemCount > 1 ? bestItemCount : primaryItem.volumeCount,
      year: earliestYear,
      releases: allReleases,
      seriesKey,
      seriesName: canonicalTitle,
      isSeriesGroup,
      totalCountLabel,
      bestItemCount,
      countUnit,
      sourceBreakdowns,
    };
  });

  if (query.trim().length > 0) {
    const userAskedForJunk = JUNK_TITLE_RE.test(query);
    const relevant = results.filter((item) => {
      if (!userAskedForJunk && JUNK_TITLE_RE.test(item.title)) return false;
      return computeQueryMatchScore(item, query) > 0;
    });
    const finalList = relevant.length > 0 ? relevant : results;
    finalList.sort((a, b) => scoreGroupedRelevance(b, query) - scoreGroupedRelevance(a, query));
    return finalList;
  }

  return results;
}
