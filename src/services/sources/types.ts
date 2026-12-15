import type { FileFormat, MediaKind, SourceMediaType } from '../../types/nocturne';

export type SourceCategory = 'ebooks' | 'manga' | 'novels' | 'audiobooks';
export type SourceAdapterType = 'json_api' | 'opds' | 'html_scraper';

export interface SourceSearchResult {
  id: string;
  sourceId: string;
  sourceName: string;
  title: string;
  author: string;
  category: SourceCategory;
  kind: MediaKind;
  format: FileFormat;
  coverUrl?: string;
  coverHeaders?: Record<string, string>;
  synopsis?: string;
  year?: number;
  sizeLabel?: string;
  sizeMb?: number;
  durationLabel?: string;
  chapterCount?: number;
  pageUrl?: string;
  downloadUrl?: string;
  alternateDownloads?: Array<{
    url: string;
    format: FileFormat;
    sizeLabel?: string;
    sizeMb?: number;
    qualityNote?: string;
  }>;
  /** Source-specific identifier (e.g. MangaDex UUID, IA identifier, AO3 work ID, RoyalRoad fiction ID) */
  externalId?: string;
  /** RSS feed URL for LibriVox / podcast-style audiobooks */
  audioRssUrl?: string;
  /** Extra metadata carried into getChapters / getDownloadUrl */
  meta?: Record<string, string>;
}

export interface SourceChapter {
  id: string;
  sourceId: string;
  title: string;
  chapterNumber?: string;
  volume?: string;
  url: string;
  pagesCount?: number;
  durationLabel?: string;
  audioUrl?: string;
  headers?: Record<string, string>;
}

export interface ResolvedDownload {
  url: string;
  format: FileFormat | string;
  filename?: string;
  headers?: Record<string, string>;
  sizeMb?: number;
}

export interface SourceHealthResult {
  ok: boolean;
  latencyMs: number;
  statusText: string;
}

export interface SourceAdapter {
  id: string;
  name: string;
  subtitle: string;
  category: SourceCategory;
  adapterType: SourceAdapterType;
  defaultEnabled: boolean;
  baseUrl: string;
  mirrorUrls?: string[];
  /** Optional Referer header required by this source's image CDN */
  imageReferer?: string;
  search(query: string, signal?: AbortSignal): Promise<SourceSearchResult[]>;
  getChapters?(item: SourceSearchResult, signal?: AbortSignal): Promise<SourceChapter[]>;
  getStreamPages?(chapter: SourceChapter, signal?: AbortSignal): Promise<string[]>;
  getChapterHtml?(chapter: SourceChapter, signal?: AbortSignal): Promise<string>;
  getDownloadUrl?(item: SourceSearchResult, signal?: AbortSignal): Promise<ResolvedDownload>;
  healthCheck(signal?: AbortSignal): Promise<SourceHealthResult>;
}

export function categoryToMediaTypes(category: SourceCategory): SourceMediaType[] {
  switch (category) {
    case 'ebooks':
      return ['books'];
    case 'manga':
      return ['manga'];
    case 'novels':
      return ['light-novels'];
    case 'audiobooks':
      return ['audiobooks'];
  }
}

export function adapterTypeToProtocol(
  adapterType: SourceAdapterType
): 'API' | 'OPDS' | 'HTTP' {
  switch (adapterType) {
    case 'json_api':
      return 'API';
    case 'opds':
      return 'OPDS';
    case 'html_scraper':
      return 'HTTP';
  }
}
