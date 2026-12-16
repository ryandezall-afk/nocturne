import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Compass,
  Headphones,
  LogIn,
  Pause,
  Play,
  Settings,
  User,
} from 'lucide-react';
import {
  AudioPlayerState,
  ConnectionMode,
  LibraryBook,
  PowerOfSimpleSession,
  TabId,
} from '../types/nocturne';
import { PRIMARY_NAV_TABS } from '../lib/navigation';
import type { EcosystemConnectionState } from '../lib/ecosystem';
import { formatTimecode } from './AudioScreen';
import { FloatingAudioPlayer } from './FloatingAudioPlayer';

interface NavigationShellProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  connectionMode: ConnectionMode;
  ecosystemState?: EcosystemConnectionState;
  accountEmail?: string | null;
  accountDisplayName?: string | null;
  session: PowerOfSimpleSession | null;
  onOpenConnectModal: () => void;
  onOpenAccountSettings?: () => void;
  activeQueueCount: number;
  activeAudioTrack: LibraryBook | null;
  audioPlayer: AudioPlayerState;
  onToggleAudioPlay: () => void;
  onAudioSeek: (bookId: string, seconds: number) => void;
  onAudioSkip: (deltaSeconds: number) => void;
  onAudioChangeRate: (rate: number) => void;
  onAudioSetSleepTimer: (minutes: number | null, endOfChapter?: boolean) => void;
  onAudioSelectChapter: (bookId: string, chapterNum: number) => void;
  onAudioStepChapter?: (bookId: string, delta: -1 | 1) => void;
  onTogglePinOffline: (bookId: string) => void;
  onDownloadForOffline?: (book: LibraryBook) => void;
  onRemoveDownloadKeepInLibrary?: (bookId: string) => void;
  audioLiveDurationSec?: number;
  hasAppUpdate?: boolean;
  children: React.ReactNode;
}

const NAV_ICONS: Record<TabId, typeof Compass> = {
  discover: Compass,
  library: BookOpen,
  audio: Headphones,
  settings: Settings,
};

const NAV_ITEMS = PRIMARY_NAV_TABS.map((item) => ({
  ...item,
  icon: NAV_ICONS[item.id],
}));

export const NavigationShell: React.FC<NavigationShellProps> = ({
  activeTab,
  onSelectTab,
  connectionMode,
  ecosystemState = 'standalone',
  accountEmail = null,
  accountDisplayName = null,
  session,
  onOpenConnectModal,
  onOpenAccountSettings,
  activeQueueCount,
  activeAudioTrack,
  audioPlayer,
  onToggleAudioPlay,
  onAudioSeek,
  onAudioSkip,
  onAudioChangeRate,
  onAudioSetSleepTimer,
  onAudioSelectChapter,
  onAudioStepChapter,
  onTogglePinOffline,
  onDownloadForOffline,
  onRemoveDownloadKeepInLibrary,
  audioLiveDurationSec,
  hasAppUpdate = false,
  children,
}) => {
  const isConnected = connectionMode === 'connected' && !!session;
  const isCloudSynced = !isConnected && ecosystemState === 'cloud_synced';
  const isSignedIn = isConnected || isCloudSynced || Boolean(accountEmail);
  const accountLabel =
    accountDisplayName?.trim() ||
    (accountEmail ? accountEmail.split('@')[0] : '') ||
    session?.username ||
    'Account';

  const [headerVisible, setHeaderVisible] = useState(true);
  const [isAtTop, setIsAtTop] = useState(true);
  const lastScrollYRef = useRef(0);

  // Restore header cleanly whenever the user switches tabs
  useEffect(() => {
    setHeaderVisible(true);
    const y = Math.max(0, window.scrollY);
    lastScrollYRef.current = y;
    setIsAtTop(y < 10);
  }, [activeTab]);

  // Hide mobile header on scroll down, reappear smoothly on scroll up
  useEffect(() => {
    let ticking = false;
    const handleScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        const currentY = Math.max(0, window.scrollY);
        const delta = currentY - lastScrollYRef.current;

        setIsAtTop(currentY < 10);

        if (currentY <= 44) {
          setHeaderVisible(true);
          lastScrollYRef.current = currentY;
        } else if (Math.abs(delta) >= 6) {
          setHeaderVisible(delta < 0);
          lastScrollYRef.current = currentY;
        }
        ticking = false;
      });
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const showFloatingMiniPlayer = Boolean(activeAudioTrack);

  const handleAccountAction = () => {
    if (isSignedIn && onOpenAccountSettings) {
      onOpenAccountSettings();
    } else {
      onOpenConnectModal();
    }
  };

  const renderAccountButton = (fullWidth = false) => {
    if (!isSignedIn) {
      return (
        <button
          type="button"
          onClick={onOpenConnectModal}
          className={`${
            fullWidth ? 'w-full justify-center' : ''
          } min-h-[34px] px-3 py-1.5 rounded-full flex items-center gap-1.5 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 border bg-cyan-500/10 dark:bg-[#141B34]/90 border-cyan-500/45 dark:border-[#38BDF8]/45 text-cyan-700 dark:text-cyan-200 hover:bg-cyan-500/20`}
        >
          <LogIn className="w-3.5 h-3.5 shrink-0" />
          <span>Sign In</span>
        </button>
      );
    }

    return (
      <button
        type="button"
        onClick={handleAccountAction}
        title={accountEmail || accountLabel}
        className={`${
          fullWidth ? 'w-full justify-between' : 'max-w-[156px]'
        } min-h-[34px] px-3 py-1.5 rounded-full flex items-center gap-1.5 text-xs font-semibold transition-all cursor-pointer shrink-0 border ${
          isConnected
            ? 'bg-emerald-500/12 dark:bg-[#0D2322]/90 border-emerald-500/55 dark:border-[#00E676]/55 text-emerald-700 dark:text-[#00E676]'
            : 'bg-violet-500/12 dark:bg-[#1B1536]/90 border-violet-500/55 dark:border-[#A855F7]/55 text-violet-700 dark:text-[#D8B4FE]'
        }`}
      >
        <span
          className={`w-2 h-2 rounded-full shrink-0 ${
            isConnected ? 'bg-[#00E676]' : 'bg-[#A855F7]'
          }`}
        />
        <span className="truncate">{accountLabel}</span>
      </button>
    );
  };

  return (
    <div className="min-h-[100dvh] nocturne-canvas flex flex-col md:flex-row">
      {/* TABLET / WIDE LEFT PERSISTENT TRANSLUCENT NAVIGATION RAIL (>= 768px) */}
      <aside className="hidden md:flex md:flex-col md:w-[88px] lg:w-[238px] shrink-0 sticky top-0 h-[100dvh] pt-safe pb-safe glass-panel-elevated border-r border-slate-200 dark:border-[#22263F] z-30">
        {/* Brand Lockup */}
        <div className="p-4 lg:px-5 flex items-center justify-center lg:justify-start gap-3 border-b border-slate-200/80 dark:border-[#22263F]">
          <img
            src="/nocturne-logo.png"
            alt="Nocturne"
            className="w-10 h-10 object-contain shrink-0 drop-shadow-[0_0_12px_rgba(0,242,254,0.42)]"
          />
          <div className="hidden lg:block min-w-0">
            <p className="text-base font-extrabold tracking-tight text-slate-900 dark:text-white leading-none">
              Nocturne
            </p>
            <p
              className={`text-[11px] font-mono-tech mt-1 truncate ${
                isConnected
                  ? 'text-emerald-600 dark:text-[#00E676]'
                  : isCloudSynced
                  ? 'text-violet-600 dark:text-[#D8B4FE]'
                  : 'text-cyan-600 dark:text-[#00F2FE]'
              }`}
            >
              {isConnected
                ? `Live · ${session.latencyMs}ms`
                : isCloudSynced
                ? 'Cloud Synced'
                : 'Standalone Mode'}
            </p>
          </div>
        </div>

        {/* Tablet Account Button */}
        <div className="hidden lg:block px-3 pt-3">{renderAccountButton(true)}</div>
        <div className="lg:hidden px-2 pt-3 flex justify-center">
          <button
            type="button"
            onClick={handleAccountAction}
            aria-label={isSignedIn ? `Account: ${accountLabel}` : 'Sign In'}
            className={`w-11 h-11 rounded-xl border flex items-center justify-center cursor-pointer ${
              isConnected
                ? 'bg-emerald-500/15 border-[#00E676]/60 text-[#00E676]'
                : isSignedIn
                ? 'bg-violet-500/15 border-[#A855F7]/60 text-[#D8B4FE]'
                : 'bg-cyan-500/12 border-[#00F2FE]/50 text-[#00F2FE]'
            }`}
          >
            {isSignedIn ? <User className="w-4 h-4" /> : <LogIn className="w-4 h-4" />}
          </button>
        </div>

        {/* 4-Tab Navigation Links */}
        <nav
          className="flex-1 px-2.5 lg:px-3 py-4 space-y-1.5 overflow-y-auto"
          aria-label="Primary navigation"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const showSettingsQueueBadge = item.id === 'settings' && activeQueueCount > 0;
            const showSettingsUpdateDot =
              item.id === 'settings' && hasAppUpdate && !showSettingsQueueBadge;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`relative w-full min-h-[48px] px-2 lg:px-3.5 py-2.5 rounded-xl flex flex-col lg:flex-row items-center justify-center lg:justify-start gap-1 lg:gap-3 transition-all cursor-pointer ${
                  isActive
                    ? 'bg-cyan-500/12 dark:bg-[#1B2246] border border-cyan-500/45 dark:border-[#2E386A]'
                    : 'border border-transparent text-slate-600 dark:text-slate-400 hover:bg-white/50 dark:hover:bg-[#141935]/70 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {isActive && (
                  <span
                    className={`hidden lg:block absolute left-0 top-2.5 bottom-2.5 w-1 rounded-r-full ${item.glowBar}`}
                  />
                )}
                <div className="relative">
                  <Icon
                    className={`w-5 h-5 ${isActive ? item.accentClass : 'text-current'}`}
                  />
                  {showSettingsQueueBadge && (
                    <span
                      title={`${activeQueueCount} active download${activeQueueCount === 1 ? '' : 's'} in Settings → Queue`}
                      className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-[#00F2FE] text-slate-950 text-[9px] font-mono-tech font-bold flex items-center justify-center shadow-[0_0_8px_rgba(0,242,254,0.75)]"
                    >
                      {activeQueueCount}
                    </span>
                  )}
                  {showSettingsUpdateDot && (
                    <span
                      title="App update available"
                      className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[#00F2FE] shadow-[0_0_8px_#00F2FE]"
                    />
                  )}
                </div>
                <span
                  className={`text-[10px] lg:text-sm font-semibold whitespace-nowrap ${
                    isActive ? 'text-slate-900 dark:text-white' : ''
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Tablet Rail Mini Audio Dock */}
        {activeAudioTrack && (
          <div className="p-3 border-t border-slate-200/80 dark:border-[#22263F]">
            <div className="rounded-xl bg-white/70 dark:bg-[#0D1124] border border-emerald-500/35 p-2.5 flex items-center justify-center lg:justify-between gap-2">
              <button
                type="button"
                onClick={() => onSelectTab('audio')}
                className="hidden lg:block min-w-0 text-left cursor-pointer"
              >
                <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                  {activeAudioTrack.title}
                </p>
                <p className="text-[10px] font-mono-tech text-emerald-600 dark:text-[#00E676]">
                  {formatTimecode(activeAudioTrack.currentSeconds ?? 0)}
                </p>
              </button>
              <button
                type="button"
                onClick={onToggleAudioPlay}
                aria-label={audioPlayer.isPlaying ? 'Pause audio' : 'Play audio'}
                className="w-9 h-9 rounded-full grad-emerald text-slate-950 flex items-center justify-center shrink-0 cursor-pointer"
              >
                {audioPlayer.isPlaying ? (
                  <Pause className="w-4 h-4 fill-slate-950" />
                ) : (
                  <Play className="w-4 h-4 fill-slate-950 ml-0.5" />
                )}
              </button>
            </div>
          </div>
        )}
      </aside>

      {/* MAIN CONTENT WRAPPER */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* MOBILE TOP APP BAR (< 768px): Canvas-matched & auto-hides on scroll down / reappears on scroll up */}
        <header
          className={`md:hidden sticky top-0 z-30 pt-safe-header transition-[transform,opacity,background-color,border-color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform ${
            headerVisible
              ? 'translate-y-0 opacity-100'
              : '-translate-y-full opacity-0 pointer-events-none'
          } ${
            isAtTop
              ? 'bg-transparent border-b border-transparent'
              : 'bg-[#F4F6FB]/80 dark:bg-[#0B0D17]/80 backdrop-blur-xl border-b border-slate-900/[0.06] dark:border-white/[0.06]'
          }`}
        >
          <div className="h-[52px] px-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0 shrink-0">
              <img
                src="/nocturne-logo.png"
                alt="Nocturne"
                className="w-8 h-8 object-contain shrink-0 drop-shadow-[0_0_10px_rgba(0,242,254,0.45)]"
              />
              <span className="text-base font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
                Nocturne
              </span>
            </div>

            {renderAccountButton(false)}
          </div>
        </header>

        {/* Scrollable Screen Container */}
        <main
          className={`flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 pt-2 sm:pt-5 ${
            showFloatingMiniPlayer ? 'main-safe-bottom-player' : 'main-safe-bottom'
          }`}
        >
          {children}
        </main>
      </div>

      {/* GLOBAL FLOATING MINI-PLAYER & EXPANDABLE MODAL (ALL 4 TABS) */}
      {showFloatingMiniPlayer && activeAudioTrack && (
        <FloatingAudioPlayer
          track={activeAudioTrack}
          player={audioPlayer}
          connectionMode={connectionMode}
          liveAudioDurationSec={audioLiveDurationSec}
          onTogglePlay={onToggleAudioPlay}
          onSeek={onAudioSeek}
          onSkip={onAudioSkip}
          onChangeRate={onAudioChangeRate}
          onSetSleepTimer={onAudioSetSleepTimer}
          onSelectChapter={onAudioSelectChapter}
          onStepChapter={onAudioStepChapter}
          onTogglePinOffline={onTogglePinOffline}
          onDownloadForOffline={onDownloadForOffline}
          onRemoveDownloadKeepInLibrary={onRemoveDownloadKeepInLibrary}
        />
      )}

      {/* MOBILE EDGE-TO-EDGE 4-TAB GLASS BOTTOM BAR (< 768px) */}
      <nav
        className="md:hidden fixed bottom-nav-safe z-40 bg-white/95 dark:bg-[#101428]/95 backdrop-blur-xl border-t border-slate-200/90 dark:border-[#242B4D] shadow-[0_-8px_28px_rgba(0,0,0,0.32)]"
        aria-label="Mobile bottom navigation"
      >
        <div className="grid grid-cols-4 items-center h-[54px] pt-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const showSettingsQueueBadge = item.id === 'settings' && activeQueueCount > 0;
            const showSettingsUpdateDot =
              item.id === 'settings' && hasAppUpdate && !showSettingsQueueBadge;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className="relative h-full flex flex-col items-center justify-center gap-0.5 cursor-pointer"
              >
                {isActive && (
                  <span
                    className={`absolute top-0 left-1/2 -translate-x-1/2 w-7 h-[3px] rounded-b-full ${item.glowBar}`}
                  />
                )}
                <div className="relative">
                  <Icon
                    className={`w-[19px] h-[19px] transition-colors ${
                      isActive
                        ? item.accentClass
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  />
                  {showSettingsQueueBadge && (
                    <span
                      title={`${activeQueueCount} active download${activeQueueCount === 1 ? '' : 's'} in Settings → Queue`}
                      className="absolute -top-1 -right-1.5 w-2.5 h-2.5 rounded-full bg-[#00F2FE] shadow-[0_0_8px_#00F2FE] animate-pulse"
                    />
                  )}
                  {showSettingsUpdateDot && (
                    <span
                      title="App update available"
                      className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-[#00F2FE] shadow-[0_0_8px_#00F2FE]"
                    />
                  )}
                </div>
                <span
                  className={`text-[10px] font-semibold tracking-tight leading-none whitespace-nowrap ${
                    isActive
                      ? item.accentClass
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
