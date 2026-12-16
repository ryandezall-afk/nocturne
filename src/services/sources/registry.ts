import type { SearchSource } from '../../types/nocturne';
import { createCustomSourceAdapter } from './customSource';
import { gutenbergAdapter } from './gutenberg';
import { internetArchiveAudioAdapter } from './internetArchiveAudio';
import { internetArchiveTextsAdapter } from './internetArchiveTexts';
import { librivoxAdapter } from './librivox';
import { mangabatAdapter } from './mangabat';
import { mangadexAdapter } from './mangadex';
import { mangakatanaAdapter } from './mangakatana';
import { mangapillAdapter } from './mangapill';
import { openLibraryAdapter } from './openLibrary';
import { readNovelFullAdapter } from './readNovelFull';
import { standardEbooksAdapter } from './standardEbooks';
import { syosetuAdapter } from './syosetu';
import { tapasNovelsAdapter } from './tapasNovels';
import {
  adapterTypeToProtocol,
  categoryToMediaTypes,
  type SourceAdapter,
  type SourceCategory,
} from './types';
import { weebCentralAdapter } from './weebCentral';
import { wikisourceAdapter } from './wikisource';

/**
 * All 15 live-tested, purpose-built standalone source adapters, grouped by category:
 * - eBooks (5): Open Library, Wikisource, Project Gutenberg, Standard Ebooks, Internet Archive Books
 * - Manga & Manhwa (5): MangaDex, Weeb Central, MangaBat / MangaNato, MangaPill, MangaKatana
 * - Light & Web Novels (3): ReadNovelFull, Tapas Novels, Syosetu (Narou)
 * - Audiobooks (2): LibriVox, Internet Archive Audiobooks
 */
export const BUILTIN_ADAPTERS: SourceAdapter[] = [
  // eBooks (5)
  openLibraryAdapter,
  wikisourceAdapter,
  gutenbergAdapter,
  standardEbooksAdapter,
  internetArchiveTextsAdapter,
  // Manga & Manhwa (5)
  mangadexAdapter,
  weebCentralAdapter,
  mangabatAdapter,
  mangapillAdapter,
  mangakatanaAdapter,
  // Light & Web Novels (3)
  readNovelFullAdapter,
  tapasNovelsAdapter,
  syosetuAdapter,
  // Audiobooks (2)
  librivoxAdapter,
  internetArchiveAudioAdapter,
];

const ADAPTER_BY_ID = new Map<string, SourceAdapter>(
  BUILTIN_ADAPTERS.map((a) => [a.id, a])
);

export function getBuiltinAdapter(id: string): SourceAdapter | undefined {
  return ADAPTER_BY_ID.get(id);
}

export function getAdapterForSource(source: SearchSource): SourceAdapter {
  const builtin = ADAPTER_BY_ID.get(source.id);
  if (builtin) return builtin;
  return createCustomSourceAdapter(source);
}

export function getAdaptersByCategory(category: SourceCategory): SourceAdapter[] {
  return BUILTIN_ADAPTERS.filter((a) => a.category === category);
}

export function getImageRefererForUrl(url: string, sourceId?: string): string | undefined {
  if (sourceId) {
    const adapter = ADAPTER_BY_ID.get(sourceId);
    if (adapter?.imageReferer) return adapter.imageReferer;
  }
  const lower = url.toLowerCase();
  if (lower.includes('chapmanganato')) {
    return 'https://chapmanganato.to/';
  }
  if (
    lower.includes('mangabats') ||
    lower.includes('manganato') ||
    lower.includes('natomanga') ||
    lower.includes('nelomanga') ||
    lower.includes('2xstorage') ||
    lower.includes('mkklcdnv')
  ) {
    return 'https://www.mangabats.com/';
  }
  if (
    lower.includes('weebcentral') ||
    lower.includes('compsci88') ||
    lower.includes('planeptune') ||
    lower.includes('official.lowee')
  ) {
    return 'https://weebcentral.com/';
  }
  if (lower.includes('readdetectiveconan') || lower.includes('mangapill')) {
    return 'https://mangapill.com/';
  }
  if (lower.includes('mangakatana')) {
    return 'https://mangakatana.com/';
  }
  if (lower.includes('bato.to') || lower.includes('mbwww') || lower.includes('mbznp') || lower.includes('xbato')) {
    return 'https://bato.to/';
  }
  if (lower.includes('asuracomic') || lower.includes('asurascans') || lower.includes('gg.asuracomic')) {
    return 'https://asuracomic.net/';
  }
  if (lower.includes('mangadex')) {
    return 'https://mangadex.org/';
  }
  return undefined;
}

/**
 * Converts all 15 built-in adapters into default SearchSource entries for
 * immediate first-launch hydration.
 */
export function buildDefaultSearchSources(): SearchSource[] {
  return BUILTIN_ADAPTERS.map((adapter, idx) => ({
    id: adapter.id,
    name: adapter.name,
    subtitle: adapter.subtitle,
    url: adapter.baseUrl,
    tier: 'direct',
    protocol: adapterTypeToProtocol(adapter.adapterType),
    mediaTypes: categoryToMediaTypes(adapter.category),
    priority: idx + 1,
    enabled: adapter.defaultEnabled,
    latencyMs: 0,
    status: 'online',
    isCustom: false,
  }));
}
