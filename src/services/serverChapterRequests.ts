import type {
  DiscoverItem,
  FileFormat,
  MediaKind,
  ServerServicesState,
  SourceReleaseOption,
} from '../types/nocturne';
import { isSelfHostedServiceConfigured } from './serverServices';

export const SERVER_CHAPTER_REQUESTS_STORAGE_KEY = 'nocturne_server_chapter_requests_v1';

export interface ServerChapterEntry {
  id: string;
  title: string;
  chapterNumber?: number;
  numberLabel?: string;
  format?: FileFormat;
  sizeLabel?: string;
  durationLabel?: string;
  suwayomiChapterId?: number;
  alreadyOnServer?: boolean;
  discoverItem?: DiscoverItem;
  release?: SourceReleaseOption;
}

export interface ServerChapterRequestRecord {
  key: string;
  title: string;
  kind: MediaKind;
  backendId: string;
  mangaId?: string;
  sentChapterIds: string[];
  sentCount: number;
  totalChapters: number;
  updatedAt: number;
}

let inMemoryRequests: Record<string, ServerChapterRequestRecord> = {};

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function';
  } catch {
    return false;
  }
}

export function normalizeServerRequestTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function buildServerRequestKey(title: string, kind: MediaKind = 'book'): string {
  const norm = normalizeServerRequestTitle(title);
  const groupKind = kind === 'audiobook' ? 'audiobook' : kind === 'manga' ? 'manga' : 'book';
  return `${groupKind}::${norm}`;
}

export function loadServerChapterRequests(): Record<string, ServerChapterRequestRecord> {
  if (!hasLocalStorage()) {
    return { ...inMemoryRequests };
  }
  try {
    const raw = localStorage.getItem(SERVER_CHAPTER_REQUESTS_STORAGE_KEY);
    if (!raw) return { ...inMemoryRequests };
    const parsed = JSON.parse(raw) as Record<string, ServerChapterRequestRecord>;
    if (parsed && typeof parsed === 'object') {
      inMemoryRequests = parsed;
      return { ...parsed };
    }
  } catch {
    // ignore corrupt storage
  }
  return { ...inMemoryRequests };
}

export function saveServerChapterRequests(
  records: Record<string, ServerChapterRequestRecord>
): void {
  inMemoryRequests = { ...records };
  if (!hasLocalStorage()) return;
  try {
    localStorage.setItem(SERVER_CHAPTER_REQUESTS_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // ignore quota errors
  }
}

export function getServerChapterRequest(
  title: string,
  kind: MediaKind = 'book'
): ServerChapterRequestRecord | null {
  const all = loadServerChapterRequests();
  const key = buildServerRequestKey(title, kind);
  if (all[key]) return all[key];
  // Fallback across book/series if kind differs
  const norm = normalizeServerRequestTitle(title);
  const match = Object.values(all).find(
    (r) => normalizeServerRequestTitle(r.title) === norm
  );
  return match ?? null;
}

export function recordServerChapterRequest(input: {
  title: string;
  kind: MediaKind;
  backendId: string;
  mangaId?: string;
  sentChapterIds: string[];
  totalChapters: number;
}): ServerChapterRequestRecord {
  const all = loadServerChapterRequests();
  const key = buildServerRequestKey(input.title, input.kind);
  const existing = all[key];
  const mergedSet = new Set<string>([
    ...(existing?.sentChapterIds ?? []),
    ...input.sentChapterIds,
  ]);
  const total = Math.max(
    input.totalChapters,
    existing?.totalChapters ?? 0,
    mergedSet.size
  );
  const next: ServerChapterRequestRecord = {
    key,
    title: input.title,
    kind: input.kind,
    backendId: input.backendId || existing?.backendId || 'server',
    mangaId: input.mangaId || existing?.mangaId,
    sentChapterIds: Array.from(mergedSet),
    sentCount: mergedSet.size,
    totalChapters: total,
    updatedAt: Date.now(),
  };
  all[key] = next;
  saveServerChapterRequests(all);
  return next;
}

export function clearServerChapterRequestsCache(): void {
  inMemoryRequests = {};
}

export function isChapterAlreadySent(
  chapter: Pick<ServerChapterEntry, 'id' | 'alreadyOnServer'>,
  sentIds: ReadonlySet<string>
): boolean {
  return Boolean(chapter.alreadyOnServer) || sentIds.has(chapter.id);
}

export function getRemainingChapters(
  chapters: ServerChapterEntry[],
  sentIds: ReadonlySet<string>
): ServerChapterEntry[] {
  return chapters.filter((ch) => !isChapterAlreadySent(ch, sentIds));
}

export function selectNextUnsentChapters(
  chapters: ServerChapterEntry[],
  sentIds: ReadonlySet<string>,
  count: number
): ServerChapterEntry[] {
  const remaining = getRemainingChapters(chapters, sentIds);
  if (count <= 0) return [];
  return remaining.slice(0, Math.min(count, remaining.length));
}

export function getDownloaderDisplayName(backendId: string): string {
  switch (backendId) {
    case 'suwayomi':
    case 'suwayomi-server':
      return 'Suwayomi';
    case 'shelfmark':
    case 'shelfmark-server':
      return 'Shelfmark';
    case 'readarr':
    case 'readarr-server':
      return 'Readarr';
    case 'qbittorrent':
      return 'qBittorrent';
    default:
      return 'Home Server';
  }
}

export function resolveActiveDownloaderForMedia(
  serverServices: ServerServicesState,
  kind: MediaKind | 'book' | 'audiobook' | 'manga',
  preferredSourceId?: string,
  homeServerConfiguredIds?: Set<string> | null
): { id: string; name: string } {
  if (preferredSourceId === 'suwayomi-server' || preferredSourceId === 'suwayomi') {
    return { id: 'suwayomi', name: 'Suwayomi' };
  }
  if (preferredSourceId === 'shelfmark-server' || preferredSourceId === 'shelfmark') {
    return { id: 'shelfmark', name: 'Shelfmark' };
  }
  if (preferredSourceId === 'readarr-server' || preferredSourceId === 'readarr') {
    return { id: 'readarr', name: 'Readarr' };
  }
  if (preferredSourceId?.startsWith('prowlarr-') || preferredSourceId === 'qbittorrent') {
    return { id: 'qbittorrent', name: 'qBittorrent' };
  }

  const isManga = kind === 'manga';
  if (isManga && isSelfHostedServiceConfigured('suwayomi', serverServices, homeServerConfiguredIds)) {
    return { id: 'suwayomi', name: 'Suwayomi' };
  }
  if (!isManga && isSelfHostedServiceConfigured('shelfmark', serverServices, homeServerConfiguredIds)) {
    return { id: 'shelfmark', name: 'Shelfmark' };
  }
  if (!isManga && isSelfHostedServiceConfigured('readarr', serverServices, homeServerConfiguredIds)) {
    return { id: 'readarr', name: 'Readarr' };
  }
  if (isSelfHostedServiceConfigured('shelfmark', serverServices, homeServerConfiguredIds)) {
    return { id: 'shelfmark', name: 'Shelfmark' };
  }
  if (isSelfHostedServiceConfigured('suwayomi', serverServices, homeServerConfiguredIds)) {
    return { id: 'suwayomi', name: 'Suwayomi' };
  }
  if (isSelfHostedServiceConfigured('readarr', serverServices, homeServerConfiguredIds)) {
    return { id: 'readarr', name: 'Readarr' };
  }
  if (
    isSelfHostedServiceConfigured('qbittorrent', serverServices, homeServerConfiguredIds) ||
    isSelfHostedServiceConfigured('prowlarr', serverServices, homeServerConfiguredIds)
  ) {
    return { id: 'qbittorrent', name: 'qBittorrent' };
  }
  return { id: 'server', name: 'Home Server' };
}

export function hasAnyServerDownloaderAvailable(
  isConnected: boolean,
  serverServices: ServerServicesState
): boolean {
  return (
    isConnected ||
    isSelfHostedServiceConfigured('shelfmark', serverServices) ||
    isSelfHostedServiceConfigured('suwayomi', serverServices) ||
    isSelfHostedServiceConfigured('prowlarr', serverServices) ||
    isSelfHostedServiceConfigured('qbittorrent', serverServices) ||
    isSelfHostedServiceConfigured('readarr', serverServices)
  );
}
