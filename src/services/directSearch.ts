import type {
  CoverTheme,
  DiscoverItem,
  SearchSource,
  SourceReleaseOption,
  SourceSearchStatus,
} from '../types/nocturne';
import { CloudflareBlockedError, SEARCH_TIMEOUT_MS } from './sources/http';
import { getAdapterForSource } from './sources/registry';
import type { SourceSearchResult } from './sources/types';

export const SEARCH_SOURCE_TIMEOUT_MS = SEARCH_TIMEOUT_MS;

const COVER_THEMES: CoverTheme[] = [
  'dune',
  'hail-mary',
  'neuromancer',
  'foundation',
  'snow-crash',
  'hobbit',
  'expanse',
  'hyperion',
  'akira',
  'blame',
  'three-body',
  'frankenstein',
  'children-time',
  'piranesi',
];

export function pickCoverTheme(seed: string): CoverTheme {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return COVER_THEMES[Math.abs(hash) % COVER_THEMES.length];
}

export interface SourceSearchOutcome {
  status: SourceSearchStatus;
  items: DiscoverItem[];
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof CloudflareBlockedError) {
    return `Cloudflare blocked (${err.status})`;
  }
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.message.toLowerCase().includes('timed out')) {
      return 'Request timed out';
    }
    return err.message;
  }
  return 'Source unreachable';
}

export function mapSourceResultToDiscoverItem(
  r: SourceSearchResult,
  source: SearchSource
): DiscoverItem {
  const isManga = r.category === 'manga' || r.kind === 'manga';
  const isAudio = r.category === 'audiobooks' || r.kind === 'audiobook';
  const sizeMb = r.sizeMb ?? (isAudio ? 95 : isManga ? 26 : 1.6);
  const sizeLabel =
    r.sizeLabel ||
    (isManga ? 'Stream / CBZ' : `${sizeMb >= 10 ? Math.round(sizeMb) : sizeMb} MB`);

  const isHtmlDetailsUrl = (u?: string) =>
    Boolean(u && /archive\.org\/details\//i.test(u));
  const resolvedDownloadUrl = isAudio
    ? r.downloadUrl && !isHtmlDetailsUrl(r.downloadUrl)
      ? r.downloadUrl
      : undefined
    : r.downloadUrl || r.pageUrl;
  const resolvedArchiveId =
    r.sourceId === 'internet-archive-texts' ||
    r.sourceId === 'internet-archive-audio' ||
    r.sourceId === 'open-library' ||
    (r.sourceId === 'librivox' &&
      Boolean(r.externalId) &&
      (r.id.startsWith('librivox-ia-') ||
        isHtmlDetailsUrl(r.pageUrl) ||
        !/^\d+$/.test(r.externalId!)))
      ? r.externalId
      : undefined;

  const primaryRelease: SourceReleaseOption = {
    id: `rel-${r.id}-0`,
    sourceId: source.id,
    sourceName: source.name,
    sourceTier: 'direct',
    format: r.format,
    sizeLabel,
    sizeMb,
    durationLabel: r.durationLabel,
    isDirect: true,
    qualityNote:
      r.category === 'novels'
        ? 'Web Novel · Live Read'
        : isManga
          ? 'Live Manga Stream / CBZ'
          : `${source.protocol} Direct`,
    downloadUrl: resolvedDownloadUrl,
    audioRssUrl: r.audioRssUrl,
    archiveIdentifier: resolvedArchiveId,
  };

  const releases: SourceReleaseOption[] = [primaryRelease];
  if (r.alternateDownloads?.length) {
    r.alternateDownloads.forEach((alt, idx) => {
      releases.push({
        id: `rel-${r.id}-${idx + 1}`,
        sourceId: source.id,
        sourceName: source.name,
        sourceTier: 'direct',
        format: alt.format,
        sizeLabel: alt.sizeLabel || (alt.format === 'PDF' ? '4.0 MB' : '1.6 MB'),
        sizeMb: alt.sizeMb ?? (alt.format === 'PDF' ? 4.0 : 1.6),
        isDirect: true,
        qualityNote: alt.qualityNote || `${alt.format} Direct`,
        downloadUrl: alt.url,
      });
    });
  }

  return {
    id: r.id,
    title: r.title,
    author: r.author || source.name,
    kind: r.kind,
    format: r.format,
    sizeLabel,
    sizeMb,
    durationLabel: r.durationLabel,
    sourceId: source.id,
    sourceName: source.name,
    sourceTier: 'direct',
    sourcesCount: releases.length,
    seeds: 0,
    coverTheme: pickCoverTheme(r.title),
    coverImageUrl: r.coverUrl,
    downloadUrl: resolvedDownloadUrl,
    mangadexMangaId: r.sourceId === 'mangadex' ? r.externalId : undefined,
    foreignBookId: r.externalId,
    synopsis: r.synopsis || `Available via ${source.name}.`,
    volumeCount: r.chapterCount,
    year: r.year ?? 0,
    releases,
  };
}

/**
 * Runs a single source's dedicated adapter (or Custom OPDS/Direct adapter)
 * and maps its results into DiscoverItem[] + SourceSearchStatus.
 */
export async function searchViaAdapter(
  source: SearchSource,
  query: string,
  signal?: AbortSignal
): Promise<SourceSearchOutcome> {
  const started = performance.now();
  const adapter = getAdapterForSource(source);

  try {
    const rawResults = await adapter.search(query, signal);
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    const items = rawResults.map((r) => mapSourceResultToDiscoverItem(r, source));

    return {
      items,
      status: {
        sourceId: source.id,
        sourceName: source.name,
        status: items.length > 0 ? 'ok' : 'empty',
        count: items.length,
        hasMore: false,
        latencyMs,
      },
    };
  } catch (err) {
    return {
      items: [],
      status: {
        sourceId: source.id,
        sourceName: source.name,
        status: 'error',
        count: 0,
        hasMore: false,
        error: formatErrorMessage(err),
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      },
    };
  }
}

/**
 * Live health check for any built-in or custom source adapter.
 */
export async function testSourceViaAdapter(
  source: SearchSource,
  signal?: AbortSignal
): Promise<{ status: 'online' | 'error'; latencyMs: number; error?: string }> {
  const adapter = getAdapterForSource(source);
  const res = await adapter.healthCheck(signal);
  return {
    status: res.ok ? 'online' : 'error',
    latencyMs: res.ok ? res.latencyMs : 0,
    error: res.ok ? undefined : res.statusText,
  };
}
