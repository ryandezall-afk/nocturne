import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Cloud,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  LogOut,
  Monitor,
  Moon,
  QrCode,
  RefreshCw,
  Server,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Type,
  Wifi,
  Zap,
} from 'lucide-react';
import {
  AppearanceMode,
  AppSettings,
  ClaimStatusResult,
  ConnectionMode,
  LibraryBook,
  PowerOfSimpleSession,
  QueueItem,
  SearchSource,
  SelfHostedServiceId,
  ServerServiceConfig,
  ServerServicesState,
  SmartRoutingRules,
  SourcePreset,
  StorageSnapshot,
  TextSizeScale,
} from '../types/nocturne';
import {
  applyCustomSupabaseConfig,
  getCustomSupabaseConfig,
  resetToOfficialCloud,
  type EcosystemConnectionState,
} from '../lib/ecosystem';
import { getSettingsPillTabs, type SettingsSubTab } from '../lib/navigation';
import {
  CURRENT_APP_VERSION,
  detectPlatform,
  getCurrentAppVersion,
  installUpdateInApp,
  platformDisplayName,
  type AppUpdateInfo,
  type UpdateInstallProgress,
} from '../lib/updates';
import { platformFeatures } from '../lib/platform';
import { CreateSourceInput } from '../services/api';
import type { UsageStatsStore } from '../services/usageStats';
import { QueueScreen } from './QueueScreen';
import { StatsDashboard } from './StatsDashboard';
import { StorageScreen } from './StorageScreen';
import { SourcesManager } from './SourcesManager';
import { ServerServicesPanel } from './ServerServicesPanel';

export type { SettingsSubTab };

interface SettingsScreenProps {
  connectionMode: ConnectionMode;
  ecosystemState: EcosystemConnectionState;
  accountEmail: string | null;
  unclaimedServer: { url: string; status: ClaimStatusResult } | null;
  isLoading: boolean;
  session: PowerOfSimpleSession | null;
  books: LibraryBook[];
  snapshot: StorageSnapshot;
  sources: SearchSource[];
  presets: SourcePreset[];
  settings: AppSettings;
  serverServices: ServerServicesState;
  onUpdateServerService: (id: SelfHostedServiceId, patch: Partial<ServerServiceConfig>) => void;
  onTestServerService: (id: SelfHostedServiceId) => Promise<void>;
  onTogglePreferServerDownloaders: (enabled: boolean) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onUpdateSmartRouting: (patch: Partial<SmartRoutingRules>) => void;
  onToggleSource: (sourceId: string) => void;
  onMoveSourcePriority: (sourceId: string, direction: 'up' | 'down') => void;
  onTestSource: (source: SearchSource) => Promise<void>;
  onAddSource: (input: CreateSourceInput) => Promise<void>;
  onUpdateSource: (source: SearchSource) => Promise<void>;
  onDeleteSource: (sourceId: string) => Promise<void>;
  onAddPreset: (preset: SourcePreset) => Promise<void>;
  onSignInCredentials: (payload: {
    serverUrl?: string;
    username: string;
    password: string;
  }) => Promise<void>;
  onLinkServer: (serverUrl: string) => Promise<void>;
  onClaimServer: (serverUrl: string) => Promise<void>;
  onTestConnection: () => Promise<void>;
  onDisconnect: () => Promise<void>;
  onOpenConnectModal: () => void;
  onEvictCache: (bookId: string) => void;
  onCleanUpFiles: () => void;
  onExportBackup: () => void;
  onSyncNow: () => void;
  onScanDeviceFolder?: () => Promise<void>;
  onOpenBook: (book: LibraryBook) => void;
  queue: QueueItem[];
  activeQueueCount: number;
  onToggleQueuePause: (id: string) => void;
  onCancelQueueItem: (id: string) => void;
  onPromoteQueueRequested: (id: string) => void;
  onReorderQueue: (fromId: string, toId: string) => void;
  onMoveQueueStep: (id: string, direction: 'up' | 'down') => void;
  onCleanUpQueue: () => void;
  onRefreshQueue: () => void;
  usageStats: UsageStatsStore;
  updateInfo: AppUpdateInfo | null;
  updateError: string | null;
  checkingUpdate: boolean;
  onCheckUpdates: () => Promise<void>;
  onUpdateNotice?: (ok: boolean, message: string) => void;
  initialSubTab?: SettingsSubTab;
  onSubTabChange?: (subTab: SettingsSubTab) => void;
}

const TEXT_SIZE_OPTIONS: { id: TextSizeScale; label: string }[] = [
  { id: 'system', label: 'Follow System' },
  { id: 'small', label: 'Small' },
  { id: 'default', label: 'Default' },
  { id: 'large', label: 'Large' },
  { id: 'xlarge', label: 'Extra Large' },
];

const FREE_ACCOUNT_BENEFITS = [
  {
    title: 'Automatic Cloud Library & Progress Sync',
    detail:
      'Back up your entire Library, reading/listening spot, bookmarks, custom sources, and theme/text preferences automatically.',
  },
  {
    title: 'Safe Across Devices, Updates & Reinstalls',
    detail:
      'Keep your library and reading spot intact across phones, tablets, in-place app updates, and fresh reinstalls.',
  },
  {
    title: 'One Unified Power of Simple Login',
    detail:
      'Sign in once across all Power of Simple ecosystem apps with Quick Phone Sign-In QR support.',
  },
];

const SERVER_SUPERPOWERS = [
  {
    title: 'Stream Massive M4B Audiobooks & Manga',
    detail:
      'Stream directly from your Home Server (Audiobookshelf, Kavita / Komga) without filling phone storage.',
  },
  {
    title: 'VPN-Protected Torrents & Private Trackers',
    detail:
      'Unlock Readarr, Prowlarr, and qBittorrent behind ProtonVPN running 24/7 in the background.',
  },
  {
    title: 'Automatic /mnt/media Offloading',
    detail:
      'Keep active reads pinned locally and offload finished downloads to your server drive automatically.',
  },
];

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  connectionMode,
  ecosystemState,
  accountEmail,
  unclaimedServer,
  isLoading,
  session,
  books,
  snapshot,
  sources,
  presets,
  settings,
  serverServices,
  onUpdateServerService,
  onTestServerService,
  onTogglePreferServerDownloaders,
  onUpdateSettings,
  onUpdateSmartRouting,
  onToggleSource,
  onMoveSourcePriority,
  onTestSource,
  onAddSource,
  onUpdateSource,
  onDeleteSource,
  onAddPreset,
  onSignInCredentials,
  onLinkServer,
  onClaimServer,
  onTestConnection,
  onDisconnect,
  onOpenConnectModal,
  onEvictCache,
  onCleanUpFiles,
  onExportBackup,
  onSyncNow,
  onScanDeviceFolder,
  onOpenBook,
  queue,
  activeQueueCount,
  onToggleQueuePause,
  onCancelQueueItem,
  onPromoteQueueRequested,
  onReorderQueue,
  onMoveQueueStep,
  onCleanUpQueue,
  onRefreshQueue,
  usageStats,
  updateInfo,
  updateError,
  checkingUpdate,
  onCheckUpdates,
  onUpdateNotice,
  initialSubTab = 'general',
  onSubTabChange,
}) => {
  const isConnected = connectionMode === 'connected' && !!session;
  const isCloudSynced = !isConnected && ecosystemState === 'cloud_synced';
  const [activeTab, setActiveTabState] = useState<SettingsSubTab>(initialSubTab);

  useEffect(() => {
    setActiveTabState(initialSubTab);
  }, [initialSubTab]);

  const setActiveTab = (next: SettingsSubTab) => {
    setActiveTabState(next);
    onSubTabChange?.(next);
  };

  // Inline sign-in state for Power of Simple tab
  const [serverUrl, setServerUrl] = useState(session?.serverUrl ?? '');
  const [username, setUsername] = useState(accountEmail ?? '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Custom self-hosted Supabase backend override state
  const [useCustomCloud, setUseCustomCloud] = useState(() => getCustomSupabaseConfig().useCustomServer);
  const [customCloudUrl, setCustomCloudUrl] = useState(() => getCustomSupabaseConfig().customSupabaseUrl);
  const [customCloudAnonKey, setCustomCloudAnonKey] = useState(() => getCustomSupabaseConfig().customSupabaseAnonKey);
  const [customCloudBusy, setCustomCloudBusy] = useState(false);
  const [customCloudStatus, setCustomCloudStatus] = useState<string | null>(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [installProgress, setInstallProgress] = useState<UpdateInstallProgress | null>(null);
  const [installedVersion, setInstalledVersion] = useState(CURRENT_APP_VERSION);

  useEffect(() => {
    let active = true;
    void getCurrentAppVersion().then((v) => {
      if (active && v) setInstalledVersion(v);
    });
    return () => {
      active = false;
    };
  }, []);

  const canSelfUpdate = platformFeatures.supportsSelfUpdateUI();
  const platformLabel = platformDisplayName(detectPlatform());

  const handleInstallUpdate = async () => {
    if (!canSelfUpdate || !updateInfo) return;
    setInstallingUpdate(true);
    setInstallProgress({
      stage: 'downloading',
      progress: 0,
      message: `Downloading v${updateInfo.latestVersion}...`,
    });
    try {
      const res = await installUpdateInApp(updateInfo, (progress) => {
        setInstallProgress(progress);
      });
      if (!res.ok) {
        setInstallProgress({ stage: 'error', message: res.message });
      }
      onUpdateNotice?.(res.ok, res.message);
    } finally {
      setInstallingUpdate(false);
    }
  };

  const activeSourcesCount = sources.filter(
    (s) => s.enabled && (s.tier === 'direct' || isConnected)
  ).length;

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setBusy(true);
    try {
      await onSignInCredentials({
        serverUrl: serverUrl.trim() || undefined,
        username: username.trim(),
        password,
      });
      setPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleLinkServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverUrl.trim()) return;
    setAuthError(null);
    setBusy(true);
    try {
      await onLinkServer(serverUrl.trim());
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to link Home Server.');
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    setBusy(true);
    try {
      await onTestConnection();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900 dark:text-white">
            App Settings
          </h1>
          <p className="text-xs font-mono-tech text-slate-500 dark:text-slate-400">
            v{installedVersion} · Standalone-First · Power of Simple Companion
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenConnectModal}
          className="min-h-[40px] px-3.5 py-2 rounded-xl glass-panel text-xs font-semibold text-cyan-700 dark:text-[#00F2FE] flex items-center gap-1.5 border border-cyan-500/45 cursor-pointer whitespace-nowrap shrink-0"
        >
          <QrCode className="w-4 h-4" />
          <span>{isConnected ? 'Mode Switcher' : 'Quick Phone Sign-In'}</span>
        </button>
      </div>

      {/* Update Available Banner */}
      {canSelfUpdate && updateInfo?.hasUpdate && activeTab !== 'updates' && (
        <section className="glass-panel-elevated rounded-2xl p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3 border border-cyan-500/55 bg-cyan-500/8">
          <div className="flex items-center gap-2.5 min-w-0">
            <Sparkles className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE] shrink-0" />
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                Update available: v{updateInfo.latestVersion}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                Installed: v{installedVersion} · Tap to view release notes &amp; install
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('updates')}
            className="min-h-[36px] px-3.5 rounded-xl grad-cyan text-slate-950 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
          >
            View Update
          </button>
        </section>
      )}

      {/* Unified Status Banner */}
      <section className="glass-panel-elevated rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-cyan-500/30">
        <div className="flex items-center gap-3.5">
          <div
            className={`w-11 h-11 rounded-xl flex items-center justify-center font-extrabold text-lg shrink-0 shadow-lg ${
              isConnected ? 'grad-emerald text-slate-950' : 'grad-violet text-white'
            }`}
          >
            N
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900 dark:text-white">
              {isConnected
                ? `Power of Simple · ${session.username}`
                : isCloudSynced
                ? `Cloud Synced · ${accountEmail || 'Power of Simple Account'}`
                : 'Nocturne Standalone Mode'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isConnected
                ? `${session.serverUrl} · Cloud sync + Home Server services active`
                : isCloudSynced
                ? 'Library, progress, bookmarks & sources backed up for free · Home Server optional'
                : 'On-device vault active · Sign in for free cloud backup (no server required)'}
            </p>
          </div>
        </div>
        <span
          className={`text-xs font-mono-tech font-semibold shrink-0 ${
            isConnected
              ? 'text-emerald-600 dark:text-[#00E676]'
              : isCloudSynced
              ? 'text-violet-600 dark:text-[#D8B4FE]'
              : 'text-cyan-600 dark:text-[#00F2FE]'
          }`}
        >
          {isConnected ? `Live · ${session.latencyMs}ms` : isCloudSynced ? 'Free Cloud Sync' : 'On-Device Only'}
        </span>
      </section>

      {/* Scrollable Pill Bar: General | Stats | Queue | Sources | Storage | Server | Updates */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1" role="tablist" aria-label="Settings sections">
        {getSettingsPillTabs(canSelfUpdate).map((tab) => {
          const active = activeTab === tab.id;
          const showUpdateDot = tab.id === 'updates' && Boolean(updateInfo?.hasUpdate);
          const showQueueCount = tab.id === 'queue' && activeQueueCount > 0;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setActiveTab(tab.id);
                if (tab.id === 'updates' && !updateInfo && !checkingUpdate) {
                  void onCheckUpdates();
                }
              }}
              className={`min-h-[40px] px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 border inline-flex items-center gap-1.5 ${
                active
                  ? 'bg-cyan-500/18 dark:bg-[#1E264D] text-cyan-700 dark:text-[#00F2FE] border-cyan-500/60 dark:border-[#00F2FE]/60 shadow-[0_0_16px_rgba(0,242,254,0.16)]'
                  : 'glass-panel text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border-transparent'
              }`}
            >
              <span>{tab.label}</span>
              {showQueueCount && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#00F2FE] text-slate-950 text-[10px] font-mono-tech font-bold inline-flex items-center justify-center">
                  {activeQueueCount}
                </span>
              )}
              {showUpdateDot && (
                <span className="w-2 h-2 rounded-full bg-[#00F2FE] shadow-[0_0_8px_#00F2FE]" />
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: GENERAL & ACCOUNT */}
      {activeTab === 'general' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          {/* Quick Shortcuts */}
          <section className="glass-panel rounded-2xl divide-y divide-slate-200 dark:divide-[#22263F]">
            <button
              type="button"
              onClick={() => setActiveTab('stats')}
              className="w-full min-h-[60px] px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-white/40 dark:hover:bg-[#161B36]/80 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <BarChart3 className="w-4 h-4 text-emerald-600 dark:text-[#00E676]" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Reading &amp; Listening Stats
                  </p>
                  <p className="text-xs font-mono-tech text-slate-500 dark:text-slate-400">
                    Streaks, time logged, format breakdown &amp; completed titles
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('queue')}
              className="w-full min-h-[60px] px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-white/40 dark:hover:bg-[#161B36]/80 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <Download className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE]" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Download Queue
                  </p>
                  <p className="text-xs font-mono-tech text-slate-500 dark:text-slate-400">
                    {activeQueueCount > 0
                      ? `${activeQueueCount} active transfer${activeQueueCount === 1 ? '' : 's'} running`
                      : 'Manage device downloads, priority order & reading list'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {activeQueueCount > 0 && (
                  <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#00F2FE] text-slate-950 text-[10px] font-mono-tech font-bold inline-flex items-center justify-center">
                    {activeQueueCount}
                  </span>
                )}
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('sources')}
              className="w-full min-h-[60px] px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-white/40 dark:hover:bg-[#161B36]/80 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <SlidersHorizontal className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE]" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Sources &amp; Indexers
                  </p>
                  <p className="text-xs font-mono-tech text-slate-500 dark:text-slate-400">
                    {activeSourcesCount} active · Smart Pick routing &amp; Prowlarr indexers
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('power-of-simple')}
              className="w-full min-h-[60px] px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-white/40 dark:hover:bg-[#161B36]/80 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <Zap
                  className={`w-4 h-4 ${
                    isConnected
                      ? 'text-emerald-600 dark:text-[#00E676]'
                      : 'text-violet-600 dark:text-[#C084FC]'
                  }`}
                />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Server Settings &amp; Self-Hosted Services
                  </p>
                  <p className="text-xs font-mono-tech text-slate-500 dark:text-slate-400">
                    {isConnected
                      ? `Connected · Kavita, Audiobookshelf, Shelfmark, Suwayomi & Home Server`
                      : 'Configure Kavita, Audiobookshelf, Shelfmark, Suwayomi & Readarr'}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('storage')}
              className="w-full min-h-[60px] px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-white/40 dark:hover:bg-[#161B36]/80 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <HardDrive className="w-4 h-4 text-sky-600 dark:text-[#4FACFE]" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Storage, Cache &amp; Backup
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Manage on-device EPUB/Manga/M4B storage and server offloading
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>

            <div className="p-4 flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  Wi-Fi Only Transfers
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Pause large manga and M4B downloads over cellular data
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.wifiOnlySync}
                onClick={() => onUpdateSettings({ wifiOnlySync: !settings.wifiOnlySync })}
                className={`w-12 h-7 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer ${
                  settings.wifiOnlySync
                    ? 'bg-emerald-500 dark:bg-[#00E676]'
                    : 'bg-slate-300 dark:bg-[#2A3158]'
                }`}
              >
                <span
                  className={`block w-6 h-6 rounded-full bg-white shadow transition-transform ${
                    settings.wifiOnlySync ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </section>

          {/* Appearance & Text Size */}
          <div className="space-y-4">
            <section className="glass-panel rounded-2xl p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Moon className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE]" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Appearance
                </h2>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                {(
                  [
                    { id: 'light', label: 'Light', icon: Sun },
                    { id: 'dark', label: 'Dark', icon: Moon },
                    { id: 'system', label: 'System', icon: Monitor },
                  ] as { id: AppearanceMode; label: string; icon: typeof Sun }[]
                ).map((mode) => {
                  const Icon = mode.icon;
                  const active = settings.appearance === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => onUpdateSettings({ appearance: mode.id })}
                      className={`min-h-[68px] p-3 rounded-xl border flex flex-col items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        active
                          ? 'bg-cyan-500/15 dark:bg-[#00F2FE]/15 border-cyan-500 dark:border-[#00F2FE] text-cyan-700 dark:text-[#00F2FE] shadow-[0_0_16px_rgba(0,242,254,0.16)]'
                          : 'bg-white/60 dark:bg-[#0F1326] border-slate-200 dark:border-[#22263F] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span className="text-xs font-semibold">{mode.label}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="glass-panel rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Type className="w-4 h-4 text-violet-600 dark:text-[#C084FC]" />
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Text Size
                  </h2>
                </div>
                <span className="text-xs font-mono-tech text-slate-500 dark:text-slate-400">
                  {TEXT_SIZE_OPTIONS.find((o) => o.id === settings.textSize)?.label}
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                {TEXT_SIZE_OPTIONS.map((opt) => {
                  const active = settings.textSize === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateSettings({ textSize: opt.id })}
                      className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-violet-500/20 border-violet-500 dark:border-[#A855F7] text-violet-700 dark:text-white'
                          : 'bg-white/60 dark:bg-[#0F1326] border-slate-200 dark:border-[#22263F] text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB: STATS DASHBOARD */}
      {activeTab === 'stats' && (
        <StatsDashboard
          stats={usageStats}
          books={books}
          onOpenBook={onOpenBook}
        />
      )}

      {/* TAB: NESTED DOWNLOAD QUEUE */}
      {activeTab === 'queue' && (
        <QueueScreen
          embedded
          connectionMode={connectionMode}
          isLoading={isLoading}
          queue={queue}
          onTogglePause={onToggleQueuePause}
          onCancelItem={onCancelQueueItem}
          onPromoteRequested={onPromoteQueueRequested}
          onReorderQueue={onReorderQueue}
          onMoveQueueStep={onMoveQueueStep}
          onCleanUpQueue={onCleanUpQueue}
          onRefreshQueue={onRefreshQueue}
          onOpenConnectModal={onOpenConnectModal}
        />
      )}

      {/* TAB 2: SOURCES & INDEXERS MANAGER */}
      {activeTab === 'sources' && (
        <SourcesManager
          connectionMode={connectionMode}
          sources={sources}
          presets={presets}
          smartRouting={settings.smartRouting}
          onUpdateSmartRouting={onUpdateSmartRouting}
          onToggleSource={onToggleSource}
          onMovePriority={onMoveSourcePriority}
          onTestSource={onTestSource}
          onAddSource={onAddSource}
          onUpdateSource={onUpdateSource}
          onDeleteSource={onDeleteSource}
          onAddPreset={onAddPreset}
          onOpenConnectModal={onOpenConnectModal}
        />
      )}

      {/* TAB 3: NESTED STORAGE & SYNC */}
      {activeTab === 'storage' && (
        <StorageScreen
          embedded
          connectionMode={connectionMode}
          isLoading={isLoading}
          books={books}
          snapshot={snapshot}
          session={session}
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onEvictCache={onEvictCache}
          onCleanUpFiles={onCleanUpFiles}
          onExportBackup={onExportBackup}
          onSyncNow={onSyncNow}
          onScanDeviceFolder={onScanDeviceFolder}
          onOpenBook={onOpenBook}
          onOpenConnectModal={onOpenConnectModal}
        />
      )}

      {/* TAB 4: SERVER SETTINGS (SELF-HOSTED SERVICES + POWER OF SIMPLE) */}
      {activeTab === 'power-of-simple' && (
        <div className="space-y-6">
          <ServerServicesPanel
            state={serverServices}
            session={session}
            onUpdateService={onUpdateServerService}
            onTestService={onTestServerService}
            onTogglePreferServerDownloaders={onTogglePreferServerDownloaders}
            chapterPickStyle={settings.serverChapterPickStyle ?? 'count'}
            chapterDefaultCount={settings.serverChapterDefaultCount ?? 10}
            onUpdateChapterBatchSettings={(patch) => onUpdateSettings(patch)}
          />

          {!isConnected ? (
          /* STANDALONE OR CLOUD_SYNCED: UNIFIED SIGN-IN / LINK SERVER + QR + SUPERPOWERS CHECKLIST */
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
            <section className="glass-panel-elevated rounded-2xl p-5 space-y-4 border border-violet-500/40">
              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {isCloudSynced ? 'Account Synced · Optional Home Server' : 'Sign in to Power of Simple'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isCloudSynced
                    ? `Signed in as ${accountEmail}. Your library & progress sync for free. Optionally link a Home Server URL below.`
                    : 'No server required — sync your library for free, or link a Home Server anytime.'}
                </p>
              </div>

              {authError && (
                <div className="rounded-xl bg-rose-500/12 border border-rose-500/45 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
                  {authError}
                </div>
              )}

              {unclaimedServer && (
                <div className="rounded-xl bg-amber-500/12 border border-amber-500/50 p-3 space-y-2">
                  <div className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">Unclaimed Power of Simple Server</p>
                      <p className="text-[11px] opacity-90">
                        {unclaimedServer.status.server_name || unclaimedServer.url} is not claimed yet.
                      </p>
                    </div>
                  </div>
                  {isCloudSynced && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await onClaimServer(unclaimedServer.url);
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold cursor-pointer"
                    >
                      Claim Home Server Now
                    </button>
                  )}
                </div>
              )}

              {isCloudSynced ? (
                <form onSubmit={handleLinkServer} className="space-y-3 pt-1">
                  <div className="rounded-xl bg-violet-500/10 border border-violet-500/35 px-3.5 py-2.5 flex items-center gap-2 text-xs text-violet-700 dark:text-[#D8B4FE]">
                    <Cloud className="w-4 h-4 shrink-0" />
                    <span>Cloud Sync active · Profile, progress &amp; bookmarks synced</span>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Home Server URL
                    </label>
                    <input
                      type="url"
                      required
                      value={serverUrl}
                      onChange={(e) => setServerUrl(e.target.value)}
                      placeholder="https://my-server.ts.net:8443"
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs font-mono-tech text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[44px] px-4 rounded-xl grad-violet text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Server className="w-4 h-4" />
                      <span>{busy ? 'Connecting...' : 'Link Home Server'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={onDisconnect}
                      className="min-h-[44px] px-3 rounded-xl border border-amber-500/55 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleSignIn} autoComplete="on" className="space-y-3 pt-1">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="settings-pos-email" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Email
                      </label>
                      <input
                        id="settings-pos-email"
                        name="email"
                        type="email"
                        inputMode="email"
                        autoComplete="username"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        required
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                      />
                    </div>
                    <div>
                      <label htmlFor="settings-pos-password" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Password
                      </label>
                      <div className="relative">
                        <input
                          id="settings-pos-password"
                          name="password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="••••••••••••"
                          className="w-full min-h-[44px] pl-3.5 pr-10 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Home Server URL <span className="font-normal opacity-70">(optional · no server needed)</span>
                    </label>
                    <input
                      type="url"
                      value={serverUrl}
                      onChange={(e) => setServerUrl(e.target.value)}
                      placeholder="https://my-server.ts.net:8443"
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs font-mono-tech text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={onOpenConnectModal}
                      className="min-h-[44px] px-3 rounded-xl border border-cyan-500/60 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <QrCode className="w-4 h-4" />
                      <span>Quick Phone QR / Sign Up</span>
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[44px] px-4 rounded-xl grad-violet text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Wifi className="w-4 h-4" />
                      <span>{busy ? 'Signing in...' : 'Sign In'}</span>
                    </button>
                  </div>
                </form>
              )}

              <div className="pt-3 border-t border-slate-200/70 dark:border-[#2D3359]/60 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-slate-800 dark:text-white">
                      Use Custom Server (Self-Hosted Auth)
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Connect to your own Supabase instance instead of Official Cloud.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={useCustomCloud}
                    disabled={customCloudBusy}
                    onClick={async () => {
                      const next = !useCustomCloud;
                      setUseCustomCloud(next);
                      setCustomCloudStatus(null);
                      if (!next) {
                        setCustomCloudBusy(true);
                        try {
                          await resetToOfficialCloud();
                          onDisconnect?.();
                          setCustomCloudStatus('Switched back to Official Cloud. Sign in again to continue.');
                        } finally {
                          setCustomCloudBusy(false);
                        }
                      }
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition ${
                      useCustomCloud ? 'bg-cyan-500' : 'bg-slate-400/60 dark:bg-slate-600/70'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${
                        useCustomCloud ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                {useCustomCloud && (
                  <div className="space-y-2.5 pt-1">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Custom Supabase URL
                      </label>
                      <input
                        type="url"
                        value={customCloudUrl}
                        onChange={(e) => setCustomCloudUrl(e.target.value)}
                        placeholder="https://supabase.yourdomain.com"
                        className="w-full min-h-[40px] px-3 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs font-mono-tech text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Custom Supabase Anon / Publishable Key
                      </label>
                      <input
                        type="password"
                        value={customCloudAnonKey}
                        onChange={(e) => setCustomCloudAnonKey(e.target.value)}
                        placeholder="eyJ... or sb_publishable_..."
                        className="w-full min-h-[40px] px-3 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs font-mono-tech text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={customCloudBusy}
                        onClick={async () => {
                          setCustomCloudBusy(true);
                          try {
                            setUseCustomCloud(false);
                            await resetToOfficialCloud();
                            onDisconnect?.();
                            setCustomCloudStatus('Reset to Official Cloud.');
                          } finally {
                            setCustomCloudBusy(false);
                          }
                        }}
                        className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-[#2D3359] text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer disabled:opacity-50"
                      >
                        Reset to Official Cloud
                      </button>
                      <button
                        type="button"
                        disabled={customCloudBusy || !customCloudUrl.trim() || !customCloudAnonKey.trim()}
                        onClick={async () => {
                          setCustomCloudBusy(true);
                          try {
                            await applyCustomSupabaseConfig({
                              useCustomServer: true,
                              customSupabaseUrl: customCloudUrl.trim(),
                              customSupabaseAnonKey: customCloudAnonKey.trim(),
                            });
                            onDisconnect?.();
                            setCustomCloudStatus('Switched to custom Supabase server. Sign in to connect.');
                          } finally {
                            setCustomCloudBusy(false);
                          }
                        }}
                        className="px-3.5 py-1.5 rounded-xl grad-violet text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                      >
                        {customCloudBusy ? 'Applying...' : 'Save & Switch Server'}
                      </button>
                    </div>
                  </div>
                )}

                {customCloudStatus && (
                  <p className="text-[11px] text-cyan-700 dark:text-[#00F2FE]">{customCloudStatus}</p>
                )}
              </div>
            </section>

            {/* Two-Tier Benefits Breakdown: Free Account + Optional Home Server */}
            <div className="space-y-4">
              <section className="glass-panel rounded-2xl p-5 space-y-3.5 border border-cyan-500/35">
                <div className="flex items-center gap-2">
                  <Cloud className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE]" />
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Free Power of Simple Account (No Server Needed)
                  </h2>
                </div>
                <div className="space-y-3">
                  {FREE_ACCOUNT_BENEFITS.map((item) => (
                    <div key={item.title} className="flex items-start gap-2.5">
                      <CheckCircle2 className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE] shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white">
                          {item.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed mt-0.5">
                          {item.detail}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <section className="glass-panel rounded-2xl p-5 space-y-3.5 border border-violet-500/35">
                <div className="flex items-center gap-2">
                  <Zap className="w-4 h-4 text-violet-600 dark:text-[#C084FC]" />
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Add a Home Server (Optional Superpowers)
                  </h2>
                </div>
                <div className="space-y-3">
                  {SERVER_SUPERPOWERS.map((item) => (
                    <div key={item.title} className="flex items-start gap-2.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 dark:text-[#00E676] shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white">
                          {item.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed mt-0.5">
                          {item.detail}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </div>
        ) : (
          /* CONNECTED: ACCOUNT STATUS, TAILSCALE MESH + PROTONVPN KILLSWITCH, AUTO-SYNCED SERVICES */
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
            <section className="glass-panel-elevated rounded-2xl p-5 space-y-4 border border-emerald-500/40">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-mono-tech text-emerald-600 dark:text-[#00E676] font-semibold">
                    Unified Session Active
                  </p>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                    {session.serverName} · {session.username}
                  </h2>
                  <p className="text-xs font-mono-tech text-slate-500 dark:text-slate-400 mt-0.5">
                    {session.serverUrl}
                  </p>
                </div>
                <span className="text-xs font-mono-tech font-bold text-emerald-600 dark:text-[#00E676]">
                  {session.latencyMs}ms
                </span>
              </div>

              {/* Tailscale Mesh & ProtonVPN Killswitch Security Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/40 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-cyan-700 dark:text-[#00F2FE]">
                    <ShieldCheck className="w-4 h-4" />
                    <span>Tailscale Mesh</span>
                  </div>
                  <p className="text-[11px] font-mono-tech text-slate-600 dark:text-slate-300">
                    {session.tailscaleMeshActive ? `Connected · ${session.tailscaleIp}` : 'Standby'}
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-violet-500/10 border border-violet-500/45 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-violet-700 dark:text-[#C084FC]">
                    <Shield className="w-4 h-4" />
                    <span>ProtonVPN Killswitch</span>
                  </div>
                  <p className="text-[11px] font-mono-tech text-slate-600 dark:text-slate-300">
                    {session.protonVpnKillswitch ? `Armed · ${session.vpnExitNode}` : 'Disabled'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleTest}
                  className="min-h-[44px] px-3 rounded-xl border border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-[#00E676] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Activity className={`w-4 h-4 ${busy ? 'animate-pulse' : ''}`} />
                  <span>{busy ? 'Testing...' : 'Test Connection'}</span>
                </button>
                <button
                  type="button"
                  onClick={onDisconnect}
                  className="min-h-[44px] px-3 rounded-xl border border-amber-500/55 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Disconnect / Switch to Standalone</span>
                </button>
              </div>
            </section>

            {/* Auto-Synced Server Services (Zero Manual API Keys) */}
            <section className="glass-panel rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Auto-Synced Server Services
                </h2>
                <span className="text-[11px] font-mono-tech text-emerald-600 dark:text-[#00E676]">
                  Session Token Provisioned
                </span>
              </div>

              <div className="space-y-2.5">
                {session.services.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                    No companion media services reported by this Home Server yet.
                  </p>
                ) : (
                  session.services.map((svc) => (
                    <div
                      key={svc.id}
                      className="p-3.5 rounded-xl bg-white/60 dark:bg-[#0D1122]/85 border border-slate-200 dark:border-[#22263F] flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 dark:text-white">
                          {svc.name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {svc.role}
                        </p>
                        <p className="text-[11px] font-mono-tech text-cyan-600 dark:text-[#00F2FE] mt-0.5">
                          {svc.detail}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-mono-tech font-semibold shrink-0 ${
                          svc.status === 'online'
                            ? 'text-emerald-600 dark:text-[#00E676]'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {svc.status === 'online' ? 'Online' : 'Standby'}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        )}
        </div>
      )}

      {/* TAB 5: APP UPDATES (EXACT MATCH TO POWER OF SIMPLE) */}
      {canSelfUpdate && activeTab === 'updates' && (
        <div className="space-y-4 max-w-2xl">
          <div className="glass-panel-elevated flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 border border-cyan-500/35">
            <div>
              <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Installed App ({platformLabel})
              </span>
              <p className="mt-0.5 font-mono-tech text-base font-bold text-slate-900 dark:text-white">
                v{installedVersion}
              </p>
            </div>
            <button
              type="button"
              disabled={checkingUpdate}
              onClick={() => void onCheckUpdates()}
              className="min-h-[40px] px-3.5 py-2 rounded-xl glass-panel border border-cyan-500/50 text-xs font-semibold text-cyan-700 dark:text-[#00F2FE] inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
              <span>{checkingUpdate ? 'Checking...' : 'Check for Updates'}</span>
            </button>
          </div>

          {updateError && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-700 dark:text-amber-300">
              {updateError}
            </div>
          )}

          {updateInfo && (
            <div className="glass-panel-elevated rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-[#22263F]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {updateInfo.hasUpdate ? (
                    <Sparkles className="w-4 h-4 text-[#00F2FE]" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 dark:text-[#00E676]" />
                  )}
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    {updateInfo.hasUpdate
                      ? `Update available: v${updateInfo.latestVersion}`
                      : `App Is Up to Date (v${updateInfo.latestVersion})`}
                  </h4>
                </div>
                {updateInfo.publishedAt && (
                  <span className="font-mono-tech text-[10px] text-slate-500 dark:text-slate-400">
                    {new Date(updateInfo.publishedAt).toLocaleDateString()}
                  </span>
                )}
              </div>

              <div className="mt-3 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-200 dark:border-[#22263F] bg-slate-100/70 dark:bg-black/25 p-3 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                {updateInfo.releaseNotes}
              </div>

              {updateInfo.assetName && (
                <p className="mt-2.5 truncate font-mono-tech text-[11px] text-slate-500 dark:text-slate-400">
                  Package: {updateInfo.assetName}
                </p>
              )}

              {installProgress && installProgress.stage !== 'idle' && (
                <div
                  className={`mt-3 rounded-xl border p-3 text-xs ${
                    installProgress.stage === 'error'
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                      : installProgress.stage === 'permission_required'
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                      : 'border-cyan-500/35 bg-cyan-500/10 text-cyan-800 dark:text-cyan-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 font-medium">
                    <span>{installProgress.message}</span>
                    {typeof installProgress.progress === 'number' &&
                      installProgress.stage === 'downloading' && (
                        <span className="font-mono-tech shrink-0">
                          {installProgress.progress}%
                        </span>
                      )}
                  </div>
                  {installProgress.stage === 'downloading' && (
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-300/60 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full grad-cyan transition-all duration-150"
                        style={{
                          width: `${
                            typeof installProgress.progress === 'number'
                              ? Math.max(4, Math.min(100, installProgress.progress))
                              : 35
                          }%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {updateInfo.hasUpdate && (
                <button
                  type="button"
                  disabled={installingUpdate}
                  onClick={() => void handleInstallUpdate()}
                  className="mt-3.5 min-h-[44px] inline-flex w-full items-center justify-center gap-2 rounded-xl grad-cyan text-slate-950 px-4 py-2.5 text-xs font-bold disabled:opacity-50 cursor-pointer shadow-[0_6px_22px_rgba(0,242,254,0.28)]"
                >
                  <Download className={`w-4 h-4 ${installingUpdate ? 'animate-bounce' : ''}`} />
                  <span>
                    {installingUpdate
                      ? installProgress?.stage === 'installing'
                        ? 'Opening installer...'
                        : typeof installProgress?.progress === 'number' &&
                          installProgress.stage === 'downloading'
                        ? `Downloading ${installProgress.progress}%`
                        : `Downloading v${updateInfo.latestVersion}...`
                      : `Download & Install Update (v${updateInfo.latestVersion})`}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
