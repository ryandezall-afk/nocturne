import type { SearchSource, SourcePreset } from '../types/nocturne';
import { buildDefaultSearchSources } from '../services/sources/registry';

/**
 * All 15 live-tested standalone source adapters, pre-enabled on first launch
 * with zero toggling, server, or API key required:
 * - eBooks (5): Open Library, Wikisource, Project Gutenberg, Standard Ebooks, Internet Archive Books
 * - Manga & Manhwa (5): MangaDex, Weeb Central, MangaBat / MangaNato, MangaPill, MangaKatana
 * - Light & Web Novels (3): ReadNovelFull, Tapas Novels, Syosetu (Narou)
 * - Audiobooks (2): LibriVox, Internet Archive Audiobooks
 */
export const DEFAULT_DIRECT_SOURCES: SearchSource[] = buildDefaultSearchSources();

/**
 * Custom & Home Server templates for the "+ Add Source / Indexer" modal.
 * Built-in standalone sources live directly in DEFAULT_DIRECT_SOURCES (no duplicates).
 */
export const BUILTIN_SOURCE_PRESETS: SourcePreset[] = [
  {
    id: 'preset-custom-opds',
    name: 'Custom OPDS Feed',
    subtitle: 'Add any Kavita, Komga, Calibre-Web, or public Atom OPDS feed URL',
    url: '',
    tier: 'direct',
    protocol: 'OPDS',
    mediaTypes: ['books', 'manga'],
    badge: 'Custom',
    isCustomTemplate: 'opds',
  },
  {
    id: 'preset-custom-direct',
    name: 'Custom Direct Site',
    subtitle: 'Add any direct HTTP/JSON/XML ebook or manga catalog endpoint',
    url: '',
    tier: 'direct',
    protocol: 'HTTP',
    mediaTypes: ['books', 'light-novels', 'manga', 'audiobooks'],
    badge: 'Custom',
    isCustomTemplate: 'direct',
  },
  {
    id: 'preset-readarr-prowlarr',
    name: 'Readarr / Prowlarr Sync',
    subtitle: 'Auto-proxied via Power of Simple Home Server',
    url: '/api/companion/proxy/readarr',
    tier: 'server',
    protocol: 'Torznab',
    mediaTypes: ['books', 'audiobooks', 'manga'],
    vpnProtected: true,
    badge: 'Home Server',
  },
];
