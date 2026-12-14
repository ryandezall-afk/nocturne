import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Cloud,
  HardDrive,
  LogOut,
  Monitor,
  Moon,
  QrCode,
  Server,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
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
  SearchSource,
  SmartRoutingRules,
  SourcePreset,
  StorageSnapshot,
  TextSizeScale,
} from '../types/nocturne';
import type { EcosystemConnectionState } from '../lib/ecosystem';
import { CreateSourceInput } from '../services/api';
import { StorageScreen } from './StorageScreen';
import { SourcesManager } from './SourcesManager';

export type SettingsSubTab = 'general' | 'sources' | 'storage' | 'power-of-simple';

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
  onOpenBook: (book: LibraryBook) => void;
  initialSubTab?: SettingsSubTab;
}

const TEXT_SIZE_OPTIONS: { id: TextSizeScale; label: string }[] = [
  { id: 'system', label: 'Follow System' },
  { id: 'small', label: 'Small' },
  { id: 'default', label: 'Default' },
  { id: 'large', label: 'Large' },
  { id: 'xlarge', label: 'Extra Large' },
];

const SERVER_SUPERPOWERS = [
  {
    title: 'VPN-Protected Readarr & Private Trackers',
    detail: 'Route torrent & usenet acquisitions exclusively through your Home Server ProtonVPN killswitch.',
  },
  {
    title: 'Zero-Storage Audiobookshelf Streaming',
    detail: 'Stream your complete M4B audiobook library with synced chapter positions across every device.',
  },
  {
    title: 'Multi-TB Offloading & Auto-Cache',
    detail: 'Keep active reads pinned locally and offload finished manga volumes automatically to /mnt/media.',
  },
  {
    title: 'Single Session Token — Zero Manual API Keys',
    detail: 'Power of Simple auto-provisions Readarr, Audiobookshelf, and qBittorrent with one login.',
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
  onOpenBook,
  initialSubTab = 'general',
}) => {
  const isConnected = connectionMode === 'connected' && !!session;
  const isCloudSynced = !isConnected && ecosystemState === 'cloud_synced';
  const [activeTab, setActiveTab] = useState<SettingsSubTab>(initialSubTab);

  // Inline sign-in state for Power of Simple tab
  const [serverUrl, setServerUrl] = useState(session?.serverUrl ?? '');
  const [username, setUsername] = useState(accountEmail ?? '');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    <div className="space-y-5 pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900 dark:text-white">
            App Settings
          </h1>
          <p className="text-xs font-mono-tech text-slate-500 dark:text-slate-400">
            v1.1.0 · Standalone-First · Power of Simple Companion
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
                ? `Cloud Synced · ${accountEmail || 'Ecosystem Account'}`
                : 'Nocturne Standalone Mode'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isConnected
                ? `${session.serverUrl} · All server services auto-synced`
                : isCloudSynced
                ? 'Theme, progress & bookmarks synced · Link a Home Server to unlock streaming'
                : 'Using direct on-device downloads & local vault storage'}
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
          {isConnected ? `Live · ${session.latencyMs}ms` : isCloudSynced ? 'Cloud Synced' : 'On-Device Only'}
        </span>
      </section>

      {/* Segmented Tabs: General | Sources & Indexers | Storage & Sync | Power of Simple */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-2xl glass-panel">
        {(
          [
            { id: 'general', label: 'General' },
            { id: 'sources', label: 'Sources & Indexers' },
            { id: 'storage', label: 'Storage & Sync' },
            { id: 'power-of-simple', label: 'Power of Simple' },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[44px] px-2 sm:px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all cursor-pointer whitespace-nowrap truncate ${
                active
                  ? 'bg-cyan-500/18 dark:bg-[#1E264D] text-cyan-700 dark:text-[#00F2FE] border border-cyan-500/60 dark:border-[#00F2FE]/60'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-transparent'
              }`}
            >
              {tab.label}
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
                    Power of Simple Connection
                  </p>
                  <p className="text-xs font-mono-tech text-slate-500 dark:text-slate-400">
                    {isConnected
                      ? `Connected · Tailscale Mesh + ProtonVPN`
                      : 'Standalone Mode · Sign in to supercharge'}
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
          onOpenBook={onOpenBook}
          onOpenConnectModal={onOpenConnectModal}
        />
      )}

      {/* TAB 4: UNIFIED POWER OF SIMPLE TAB */}
      {activeTab === 'power-of-simple' &&
        (!isConnected ? (
          /* STANDALONE OR CLOUD_SYNCED: UNIFIED SIGN-IN / LINK SERVER + QR + SUPERPOWERS CHECKLIST */
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
            <section className="glass-panel-elevated rounded-2xl p-5 space-y-4 border border-violet-500/40">
              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {isCloudSynced ? 'Link Your Home Server' : 'Sign in with Power of Simple'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isCloudSynced
                    ? `Signed in as ${accountEmail}. Point Nocturne to your Power of Simple server URL.`
                    : 'Sign in once to sync reading progress and auto-discover your Home Server.'}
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
                <form onSubmit={handleSignIn} className="space-y-3 pt-1">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Home Server URL <span className="font-normal opacity-70">(optional · auto-discovered)</span>
                    </label>
                    <input
                      type="url"
                      value={serverUrl}
                      onChange={(e) => setServerUrl(e.target.value)}
                      placeholder="https://my-server.ts.net:8443"
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs font-mono-tech text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Email
                      </label>
                      <input
                        type="email"
                        required
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Password
                      </label>
                      <input
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••••••"
                        className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                      />
                    </div>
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
            </section>

            {/* Checklist of Server Superpowers */}
            <section className="glass-panel rounded-2xl p-5 space-y-3.5">
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-violet-600 dark:text-[#C084FC]" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  What Connecting Unlocks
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
        ))}
    </div>
  );
};
