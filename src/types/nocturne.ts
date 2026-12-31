export type TabId = 'discover' | 'library' | 'audio' | 'settings';

export type ConnectionMode = 'standalone' | 'connected';

export type MediaKind = 'book' | 'audiobook' | 'series' | 'manga';

export type DiscoverFilter = 'all' | 'book' | 'manga' | 'light-novel' | 'audiobook';

export type FileFormat = 'EPUB' | 'PDF' | 'M4B' | 'MP3' | 'CBZ' | 'CBR';

export type SourceTier = 'direct' | 'server';

export type SourceMediaType = 'books' | 'light-novels' | 'manga' | 'audiobooks';

export type BookLocation = 'local' | 'server' | 'both' | 'stream';

export type StorageMode = 'stream' | 'offline';

export type QueueOrigin = 'device' | 'server';

export type CoverTheme =
  | 'dune'
  | 'hail-mary'
  | 'neuromancer'
  | 'foundation'
  | 'snow-crash'
  | 'hobbit'
  | 'expanse'
  | 'hyperion'
  | 'akira'
  | 'blame'
  | 'three-body'
  | 'frankenstein'
  | 'children-time'
  | 'piranesi';

export interface SearchSource {
  id: string;
  name: string;
  subtitle: string;
  url: string;
  searchUrlTemplate?: string;
  tier: SourceTier;
  protocol: 'HTTP' | 'Usenet' | 'Torrents' | 'Torznab' | 'OPDS' | 'API';
  mediaTypes: SourceMediaType[];
  priority: number;
  enabled: boolean;
  latencyMs: number;
  status: 'online' | 'error' | 'testing';
  vpnProtected?: boolean;
  apiKey?: string;
  isCustom?: boolean;
}

export interface SourcePreset {
  id: string;
  sourceId?: string;
  name: string;
  subtitle: string;
  url: string;
  searchUrlTemplate?: string;
  tier: SourceTier;
  protocol: SearchSource['protocol'];
  mediaTypes: SourceMediaType[];
  vpnProtected?: boolean;
  badge?: string;
  isProwlarrBundle?: boolean;
  isCustomTemplate?: 'opds' | 'direct';
}

export interface SourceSearchStatus {
  sourceId: string;
  sourceName: string;
  status: 'ok' | 'error' | 'empty' | 'searching';
  count: number;
  hasMore: boolean;
  error?: string;
  latencyMs: number;
}

export interface SearchCatalogResult {
  items: DiscoverItem[];
  sourceStatuses: SourceSearchStatus[];
  hasMore: boolean;
  page: number;
  pendingSources?: number;
  fromCache?: boolean;
}

export type CoverageUnit = 'books' | 'chapters' | 'volumes';

export type ChapterItemRole = 'main' | 'duplicate' | 'split-part' | 'extra' | 'spinoff';

export interface ChapterItemClassification {
  role: ChapterItemRole;
  canonicalNumber?: number;
  partIndex?: number;
  partTotal?: number;
  label: string;
  shortBadge: string;
  skipRecommended: boolean;
}

export type DiagnosticTone = 'positive' | 'neutral' | 'warning' | 'danger';

export interface SourceDiagnosticBadge {
  label: string;
  tone: DiagnosticTone;
}

export interface SourceHealthMetrics {
  rawItemCount: number;
  uniqueMainUnits: number;
  duplicateCount: number;
  splitPartCount: number;
  extraCount: number;
  spinoffItemCount: number;
  gapCount: number;
  missingCount: number | null;
  overshootCount: number | null;
  coverageRatio: number | null;
  isSpinoffOrAnthologyMismatch: boolean;
  isOmnibusOrBoxSet: boolean;
  hasCleanNumbering: boolean;
}

export interface SourceSmartEvaluation {
  sourceId: string;
  score: number;
  isActionable: boolean;
  isHealthySeeds: boolean;
  health: SourceHealthMetrics;
  reasonBadges: SourceDiagnosticBadge[];
  warnings: string[];
  itemClassifications: Record<string, ChapterItemClassification>;
}

export interface SmartPickResult {
  winner: ResolvedSourceEntry | null;
  winnerEvaluation: SourceSmartEvaluation | null;
  smartPickReason: string;
  evaluationsBySourceId: Record<string, SourceSmartEvaluation>;
  rankedSources: ResolvedSourceEntry[];
  officialTargetCount: number | null;
  officialTargetUnit: CoverageUnit | null;
}

export interface SourceCoverageItem {
  id: string;
  title: string;
  number?: number;
  numberLabel?: string;
  format: FileFormat;
  sizeLabel: string;
  sizeMb: number;
  durationLabel?: string;
  release: SourceReleaseOption;
  discoverItem: DiscoverItem;
  classification?: ChapterItemClassification;
}

export interface SourceCoverageBreakdown {
  sourceId: string;
  sourceName: string;
  sourceTier: SourceTier;
  protocolBadge: 'Direct' | 'OPDS' | 'VPN Torrent' | 'Home Server' | 'API';
  itemCount: number;
  unit: CoverageUnit;
  rangeSummary?: string;
  coverageLabel: string;
  bestFormat: FileFormat;
  items: SourceCoverageItem[];
  mangadexMangaId?: string;
  chaptersLoaded?: boolean;
}

export interface SmartRoutingRules {
  preferredBookFormat: 'EPUB' | 'PDF' | 'ANY';
  preferredAudioFormat: 'M4B' | 'MP3';
  connectedPreference: 'server-torrents' | 'fast-direct';
  minTorrentSeeds: number;
}

export interface SourceReleaseOption {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceTier: SourceTier;
  format: FileFormat;
  sizeLabel: string;
  sizeMb: number;
  durationLabel?: string;
  seeds?: number;
  peers?: number;
  isDirect?: boolean;
  vpnProtected?: boolean;
  qualityNote?: string;
  downloadUrl?: string;
  magnetUrl?: string;
  torrentUrl?: string;
  guid?: string;
  indexerId?: number;
  readarrBookId?: number;
  foreignBookId?: string;
  shelfmarkId?: string;
  shelfmarkSource?: string;
  shelfmarkSourceId?: string;
  shelfmarkProvider?: string;
  shelfmarkPayload?: Record<string, unknown>;
  mangadexChapterId?: string;
  audioRssUrl?: string;
  archiveIdentifier?: string;
}

export type OfficialCountSource =
  | 'anilist'
  | 'mangadex'
  | 'wikidata'
  | 'hardcover'
  | 'open-library'
  | 'inferred';

export type SeriesBookRole = 'main' | 'spinoff' | 'companion' | 'omnibus';

export interface CatalogSeriesBook {
  id: string;
  title: string;
  author: string;
  seriesPosition?: number;
  year?: number;
  isbn?: string;
  coverImageUrl?: string;
  synopsis?: string;
  role?: SeriesBookRole;
  isMainLine?: boolean;
}

export interface DiscoverItem {
  id: string;
  title: string;
  author: string;
  kind: MediaKind;
  format: FileFormat;
  sizeLabel: string;
  sizeMb: number;
  durationLabel?: string;
  sourceId: string;
  sourceName: string;
  sourceTier: SourceTier;
  sourcesCount: number;
  seeds: number;
  coverTheme: CoverTheme;
  coverImageUrl?: string;
  downloadUrl?: string;
  mangadexMangaId?: string;
  foreignBookId?: string;
  synopsis: string;
  volumeCount?: number;
  year: number;
  releases: SourceReleaseOption[];
  seriesKey?: string;
  seriesName?: string;
  seriesNumber?: number;
  isSeriesGroup?: boolean;
  totalCountLabel?: string;
  bestItemCount?: number;
  countUnit?: CoverageUnit;
  sourceBreakdowns?: SourceCoverageBreakdown[];
  // Stage 1 Canonical Metadata fields
  isCatalogOnly?: boolean;
  isLightNovel?: boolean;
  catalogSource?: 'open-library' | 'google-books' | 'apple-books' | 'anilist' | 'mangadex' | 'web-novel';
  aliases?: string[];
  isbn?: string;
  status?: string;
  totalChapters?: number;
  totalVolumes?: number;
  /** Canonical official counts when verified from a metadata authority */
  officialChapterCount?: number;
  officialVolumeCount?: number;
  officialBookCount?: number;
  seriesStatus?: string;
  officialCountSource?: OfficialCountSource;
  officialCountVerified?: boolean;
  popularityScore?: number;
  seriesBooks?: CatalogSeriesBook[];
}

export interface ResolvedSourceEntry {
  sourceId: string;
  sourceName: string;
  sourceTier: SourceTier;
  protocolBadge: 'Direct' | 'OPDS' | 'VPN Torrent' | 'Home Server' | 'API';
  /** Exact title matched on this source (shown when it differs from canonical title) */
  matchedTitle?: string;
  /** True when live chapters, audio tracks, or downloadable editions are actively available */
  hasActiveContent?: boolean;
  itemCount: number;
  unit: CoverageUnit;
  rangeSummary?: string;
  coverageLabel: string;
  latestChapterLabel?: string;
  bestFormat: FileFormat;
  items: SourceCoverageItem[];
  bestRelease: SourceReleaseOption;
  mangadexMangaId?: string;
  chaptersLoaded: boolean;
  latencyMs: number;
}

export interface UnavailableSourceEntry {
  sourceId: string;
  sourceName: string;
  reason: string;
  isBlocked?: boolean;
}

export interface BookSourceMatch {
  bookKey: string;
  bookTitle: string;
  sourceId: string;
  sourceName: string;
  sourceTier: SourceTier;
  protocolBadge: 'Direct' | 'OPDS' | 'VPN Torrent' | 'Home Server' | 'API';
  format: FileFormat;
  sizeLabel: string;
  sizeMb: number;
  durationLabel?: string;
  seeds?: number;
  vpnProtected?: boolean;
  release: SourceReleaseOption;
  discoverItem: DiscoverItem;
}

export interface SourceResolutionSnapshot {
  itemId: string;
  status: 'idle' | 'resolving' | 'done';
  totalSources: number;
  completedSources: number;
  pendingSources: number;
  sources: ResolvedSourceEntry[];
  unavailableSources: UnavailableSourceEntry[];
  bookMatchesByTitle: Record<string, BookSourceMatch[]>;
}

export interface BookChapter {
  id: string;
  title: string;
  paragraphs: string[];
  html?: string;
  isImageHeavy?: boolean;
}

export interface HighlightItem {
  id: string;
  bookId: string;
  chapterIndex: number;
  paragraphIndex: number;
  excerpt: string;
  note: string;
  color: 'cyan' | 'violet' | 'amber' | 'emerald';
  createdAt: string;
}

export interface BookmarkItem {
  id: string;
  cloudId?: string;
  bookId: string;
  chapterIndex: number;
  pageIndex: number;
  label: string;
  createdAt: string;
}

export interface MangaPageSpec {
  id: string;
  pageNumber: number;
  chapterTitle: string;
  isDoubleSpread?: boolean;
  sceneType:
    | 'cityscape'
    | 'confrontation'
    | 'cockpit'
    | 'spread-bridge'
    | 'dialogue'
    | 'action-slash'
    | 'monolith'
    | 'orbital-drop'
    | 'alley'
    | 'spread-megastructure'
    | 'reactor'
    | 'epilogue';
  caption?: string;
  sfx?: string;
  bubbles: { text: string; x: number; y: number; align?: 'left' | 'right' }[];
}

export interface ChapterProgressEntry {
  chapterId: string;
  chapterTitle?: string;
  chapterUrl?: string;
  progress: number; // 0 to 100
  completed: boolean;
  currentPage?: number;
  totalPages?: number;
  updatedAt: number;
}

export interface SeriesChapterEntry {
  id: string;
  title: string;
  chapterNumber?: number;
  numberLabel?: string;
  sourceId: string;
  sourceName: string;
  chapterUrl?: string;
  chapterId?: string;
  mangadexChapterId?: string;
  format?: FileFormat;
  sizeMb?: number;
  offlineDownloaded?: boolean;
  offlineSizeBytes?: number;
}

export interface LibraryBook {
  id: string;
  title: string;
  author: string;
  narrator?: string;
  kind: 'book' | 'audiobook' | 'manga';
  format: FileFormat;
  sizeLabel: string;
  sizeMb: number;
  durationLabel?: string;
  durationSeconds?: number;
  currentSeconds?: number;
  currentChapter?: number;
  totalChapters?: number;
  progress: number; // 0 to 100
  statusLabel: string;
  coverTheme: CoverTheme;
  seriesId?: string;
  seriesOrder?: number;
  location: BookLocation;
  storageMode?: StorageMode;
  cachedLocally: boolean;
  bitrate?: string;
  synopsis: string;
  year: number;
  lastOpenedAt: number;
  addedAt?: number;
  updatedAt?: number;
  chapters?: BookChapter[];
  mangaPages?: MangaPageSpec[];
  pageImageUrls?: string[];
  coverImageUrl?: string;
  streamUrl?: string;
  sourceId?: string;
  sourceUrl?: string;
  localFilePath?: string;
  serviceSource?: 'local' | 'readarr' | 'audiobookshelf' | 'kavita' | 'komga' | 'mangadex' | 'direct';
  mangadexMangaId?: string;
  mangadexChapterId?: string;
  audioRssUrl?: string;
  archiveIdentifier?: string;
  komgaSeriesId?: string;
  komgaBookId?: string;
  kavitaSeriesId?: string;
  kavitaChapterId?: string;
  audiobookshelfItemId?: string;
  audioChapters?: { id: string; title: string; start: number; end: number; streamUrl?: string }[];
  chapterProgress?: Record<string, ChapterProgressEntry>;
  lastReadChapterId?: string;
  lastReadChapterTitle?: string;
  lastReadChapterUrl?: string;
  /** Multi-source chapter manifest for series with per-chapter attribution & offline state */
  seriesChapters?: SeriesChapterEntry[];
  /** Compact set of chapter IDs currently stored offline in localVault */
  downloadedChapterIds?: string[];
  /** Canonical official series chapter count (for missing-chapter detection) */
  officialTotalChapters?: number;
  primarySourceName?: string;
  aliases?: string[];
  /** Server-side chapter request tracking (for partial sends & requesting more later) */
  serverRequestedChapterIds?: string[];
  serverRequestedCount?: number;
  serverTotalChapters?: number;
  serverBackendId?: string;
  serverMangaId?: string;
}

export interface SeriesCollection {
  id: string;
  title: string;
  author: string;
  totalVolumes: number;
  completedVolumes: number;
  format: FileFormat;
  coverTheme: CoverTheme;
  description: string;
  volumeIds: string[];
}

export interface QueueItem {
  id: string;
  discoverId?: string;
  bookId?: string;
  chapterId?: string;
  title: string;
  author: string;
  kind: MediaKind;
  format: FileFormat;
  sizeLabel: string;
  sizeMb: number;
  sourceName: string;
  origin: QueueOrigin;
  seeds: number;
  status: 'downloading' | 'paused' | 'queued' | 'requested' | 'completed';
  progress: number;
  speedMbps: number;
  etaLabel: string;
  coverTheme: CoverTheme;
  coverImageUrl?: string;
  downloadUrl?: string;
  magnetUrl?: string;
  torrentHash?: string;
  readarrCommandId?: number;
  sourceTier?: SourceTier;
  errorMessage?: string;
}

export type SelfHostedServiceId =
  | 'kavita'
  | 'audiobookshelf'
  | 'shelfmark'
  | 'suwayomi'
  | 'prowlarr'
  | 'qbittorrent'
  | 'readarr';

export type ServerServiceCategory = 'library' | 'downloader';

export type ServerServiceStatus = 'connected' | 'not_configured' | 'unreachable';

export interface ServerServiceConfig {
  id: SelfHostedServiceId;
  enabled: boolean;
  url: string;
  apiKey: string;
  status: ServerServiceStatus;
  latencyMs?: number;
  lastError?: string;
  lastStatusCode?: number;
  lastTargetUrl?: string;
  lastTestedAt?: number;
  viaHomeServer?: boolean;
}

export interface ServerServicesState {
  services: Record<SelfHostedServiceId, ServerServiceConfig>;
  preferServerDownloaders: boolean;
  preferServerDownloadersUserOverride?: boolean;
}

export interface SyncedServiceStatus {
  id: 'readarr' | 'shelfmark' | 'prowlarr' | 'audiobookshelf' | 'qbittorrent' | 'kavita' | 'komga' | 'suwayomi';
  name: string;
  role: string;
  status: 'online' | 'syncing' | 'standby';
  detail: string;
}

export interface ClaimStatusResult {
  claimed: boolean;
  supabase_auth_enabled: boolean;
  server_name: string;
}

export interface PowerOfSimpleSession {
  serverName: string;
  serverUrl: string;
  username: string;
  latencyMs: number;
  tailscaleMeshActive: boolean;
  tailscaleIp: string;
  protonVpnKillswitch: boolean;
  vpnExitNode: string;
  storageUsedTb: number;
  storageTotalTb: number;
  mountPath: string;
  services: SyncedServiceStatus[];
}

export interface StorageSnapshot {
  localCapacityGb: number;
  localBaselineEpubGb: number;
  localBaselineMangaGb: number;
  localBaselineAudioGb: number;
  localMountLabel: string;
  serverMountPath: string;
  serverUsedTb: number;
  serverTotalTb: number;
}

export type AppearanceMode = 'light' | 'dark' | 'system';
export type TextSizeScale = 'system' | 'small' | 'default' | 'large' | 'xlarge';

export interface AppSettings {
  appearance: AppearanceMode;
  textSize: TextSizeScale;
  autoCacheActiveBooks: boolean;
  autoOffloadFinishedManga: boolean;
  wifiOnlySync: boolean;
  smartRouting: SmartRoutingRules;
  serverChapterBatchMode?: 'ask' | 'count' | 'all';
  serverChapterDefaultCount?: number;
  serverChapterPickStyle?: 'count' | 'individual';
}

export interface AudioPlayerState {
  activeBookId: string | null;
  isPlaying: boolean;
  playbackRate: number;
  sleepTimerMinutes: number | null;
  sleepTimerRemainingSec: number | null;
  sleepTimerEndOfChapter?: boolean;
  isSheetOpen: boolean;
}

export interface ToastMessage {
  id: string;
  message: string;
  detail?: string;
  tone?: 'cyan' | 'violet' | 'emerald' | 'amber';
  actionLabel?: string;
  onAction?: () => void;
}
