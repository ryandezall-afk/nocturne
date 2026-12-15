import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Download,
  Folder,
  HardDrive,
  Headphones,
  Layers,
  RefreshCw,
  Server,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  AppSettings,
  ConnectionMode,
  LibraryBook,
  PowerOfSimpleSession,
  StorageSnapshot,
} from '../types/nocturne';

interface StorageScreenProps {
  connectionMode: ConnectionMode;
  isLoading: boolean;
  books: LibraryBook[];
  snapshot: StorageSnapshot;
  session: PowerOfSimpleSession | null;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onEvictCache: (bookId: string) => void;
  onCleanUpFiles: () => void;
  onClearCategory?: (category: 'epub' | 'manga' | 'audiobooks' | 'cache') => void;
  onExportBackup: () => void;
  onSyncNow: () => void;
  onScanDeviceFolder?: () => Promise<void>;
  onOpenBook: (book: LibraryBook) => void;
  onOpenConnectModal: () => void;
  embedded?: boolean;
}

export const StorageScreen: React.FC<StorageScreenProps> = ({
  connectionMode,
  isLoading,
  books,
  snapshot,
  session,
  settings,
  onUpdateSettings,
  onEvictCache,
  onCleanUpFiles,
  onClearCategory,
  onExportBackup,
  onSyncNow,
  onScanDeviceFolder,
  onOpenBook,
  onOpenConnectModal,
  embedded = false,
}) => {
  const isConnected = connectionMode === 'connected' && !!session;

  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({
    epub: true,
    cbz: true,
    m4b: false,
  });
  const [syncing, setSyncing] = useState(false);
  const [scanningFolder, setScanningFolder] = useState(false);

  const cachedGroups = useMemo(() => {
    const epub = books.filter((b) => b.cachedLocally && b.kind === 'book');
    const cbz = books.filter((b) => b.cachedLocally && b.kind === 'manga');
    const m4b = books.filter((b) => b.cachedLocally && b.kind === 'audiobook');

    const epubGb = +Math.max(
      snapshot.localBaselineEpubGb,
      epub.reduce((acc, b) => acc + b.sizeMb / 1024, 0)
    ).toFixed(3);
    const mangaGb = +Math.max(
      snapshot.localBaselineMangaGb,
      cbz.reduce((acc, b) => acc + b.sizeMb / 1024, 0)
    ).toFixed(3);
    const audioGb = +Math.max(
      snapshot.localBaselineAudioGb,
      m4b.reduce((acc, b) => acc + b.sizeMb / 1024, 0)
    ).toFixed(3);

    const totalLocalGb = +(epubGb + mangaGb + audioGb).toFixed(2);
    return { epub, cbz, m4b, epubGb, mangaGb, audioGb, totalLocalGb };
  }, [books, snapshot]);

  const localCapacityGb = Math.max(1, snapshot.localCapacityGb);
  const localPct = Math.min(100, Math.round((cachedGroups.totalLocalGb / localCapacityGb) * 100));
  const localFreeGb = Math.max(0, +(localCapacityGb - cachedGroups.totalLocalGb).toFixed(1));

  const epubBarPct = Math.min(100, (cachedGroups.epubGb / localCapacityGb) * 100);
  const mangaBarPct = Math.min(100, (cachedGroups.mangaGb / localCapacityGb) * 100);
  const audioBarPct = Math.min(100, (cachedGroups.audioGb / localCapacityGb) * 100);

  const serverUsedTb = session?.storageUsedTb ?? snapshot.serverUsedTb;
  const serverTotalTb = Math.max(0.1, session?.storageTotalTb ?? snapshot.serverTotalTb);
  const serverPct = Math.min(100, Math.round((serverUsedTb / serverTotalTb) * 100));
  const serverFreeTb = Math.max(0, +(serverTotalTb - serverUsedTb).toFixed(1));

  const toggleFolder = (key: string) => {
    setExpandedFolders((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSync = () => {
    setSyncing(true);
    onSyncNow();
    window.setTimeout(() => setSyncing(false), 700);
  };

  const folders = [
    {
      key: 'epub',
      label: 'Books (EPUB / PDF)',
      sizeText: `${cachedGroups.epubGb.toFixed(1)} GB`,
      items: cachedGroups.epub,
      icon: BookOpen,
      accent: 'text-cyan-600 dark:text-[#00F2FE]',
    },
    {
      key: 'cbz',
      label: 'Manga & Comics (CBZ)',
      sizeText: `${cachedGroups.mangaGb.toFixed(1)} GB`,
      items: cachedGroups.cbz,
      icon: Layers,
      accent: 'text-violet-600 dark:text-[#C084FC]',
    },
    {
      key: 'm4b',
      label: 'Audiobooks (M4B)',
      sizeText: `${cachedGroups.audioGb.toFixed(1)} GB`,
      items: cachedGroups.m4b,
      icon: Headphones,
      accent: 'text-emerald-600 dark:text-[#00E676]',
    },
  ];

  return (
    <div className={embedded ? 'space-y-4' : 'space-y-5 pb-8'}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {embedded ? (
            <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              Storage &amp; Sync
            </h2>
          ) : (
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-slate-900 dark:text-white">
              Storage &amp; Sync
            </h1>
          )}
          <p className="text-xs font-mono-tech text-slate-500 dark:text-slate-400">
            {isConnected
              ? 'Local Device Vault & Home Server Drive (/mnt/media)'
              : 'Standalone On-Device Storage & Backup'}
          </p>
        </div>
        <button
          type="button"
          onClick={onCleanUpFiles}
          className="min-h-[40px] px-4 py-2 rounded-xl glass-panel text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 hover:border-cyan-500 dark:hover:border-[#00F2FE] transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Trash2 className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00F2FE]" />
          <span>Clean Up Finished</span>
        </button>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5" aria-busy="true">
          <div className="glass-panel rounded-2xl h-56 animate-pulse" />
          <div className="glass-panel rounded-2xl h-56 animate-pulse" />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
          {/* Left Pane: Card 1 (Always Visible Local Storage) + Card 2 (Mode-Adaptive) */}
          <div className="space-y-4">
            {/* CARD 1: LOCAL DEVICE STORAGE (ALWAYS VISIBLE) */}
            <section className="glass-panel-elevated rounded-2xl p-4 sm:p-5 space-y-4 border border-cyan-500/35">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-center text-cyan-600 dark:text-[#00F2FE]">
                    <HardDrive className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                      Local Device Storage
                    </h2>
                    <p className="text-xs font-mono-tech text-slate-500 dark:text-slate-400">
                      {snapshot.localMountLabel}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {onScanDeviceFolder && (
                    <button
                      type="button"
                      disabled={scanningFolder}
                      onClick={async () => {
                        setScanningFolder(true);
                        try {
                          await onScanDeviceFolder();
                        } finally {
                          setScanningFolder(false);
                        }
                      }}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl border border-emerald-500/55 bg-emerald-500/10 text-emerald-700 dark:text-[#00E676] text-xs font-semibold flex items-center gap-1.5 hover:bg-emerald-500/20 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      <Folder className={`w-3.5 h-3.5 ${scanningFolder ? 'animate-pulse' : ''}`} />
                      <span>{scanningFolder ? 'Scanning...' : 'Scan Device Folder'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onExportBackup}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl border border-cyan-500/55 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] text-xs font-semibold flex items-center gap-1.5 hover:bg-cyan-500/20 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Backup / Export</span>
                  </button>
                </div>
              </div>

              {/* Segmented EPUB / Manga / Audiobook Breakdown Bar */}
              <div className="space-y-2">
                <div className="h-3 rounded-full bg-slate-200 dark:bg-[#1B2040] overflow-hidden flex">
                  <div
                    className="h-full bg-[#00F2FE] transition-all duration-500"
                    style={{ width: `${Math.max(2, epubBarPct)}%` }}
                    title={`EPUB: ${cachedGroups.epubGb} GB`}
                  />
                  <div
                    className="h-full bg-[#A855F7] transition-all duration-500"
                    style={{ width: `${Math.max(2, mangaBarPct)}%` }}
                    title={`Manga: ${cachedGroups.mangaGb} GB`}
                  />
                  <div
                    className="h-full bg-[#00E676] transition-all duration-500"
                    style={{ width: `${Math.max(2, audioBarPct)}%` }}
                    title={`Audiobooks: ${cachedGroups.audioGb} GB`}
                  />
                </div>

                <div className="flex items-center justify-between text-xs font-mono-tech">
                  <span className="text-slate-800 dark:text-slate-200 font-semibold">
                    {cachedGroups.totalLocalGb} GB used of {localCapacityGb} GB ({localPct}%)
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    {localFreeGb} GB free
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-1 text-[11px] font-mono-tech">
                  <div className="rounded-xl bg-slate-100/80 dark:bg-[#0D1122] px-2.5 py-2 border border-slate-200/70 dark:border-[#22263F]">
                    <span className="block text-cyan-600 dark:text-[#00F2FE] font-semibold">
                      EPUB
                    </span>
                    <span className="text-slate-800 dark:text-slate-200">
                      {cachedGroups.epubGb.toFixed(1)} GB
                    </span>
                  </div>
                  <div className="rounded-xl bg-slate-100/80 dark:bg-[#0D1122] px-2.5 py-2 border border-slate-200/70 dark:border-[#22263F]">
                    <span className="block text-violet-600 dark:text-[#C084FC] font-semibold">
                      Manga
                    </span>
                    <span className="text-slate-800 dark:text-slate-200">
                      {cachedGroups.mangaGb.toFixed(1)} GB
                    </span>
                  </div>
                  <div className="rounded-xl bg-slate-100/80 dark:bg-[#0D1122] px-2.5 py-2 border border-slate-200/70 dark:border-[#22263F]">
                    <span className="block text-emerald-600 dark:text-[#00E676] font-semibold">
                      Audio
                    </span>
                    <span className="text-slate-800 dark:text-slate-200">
                      {cachedGroups.audioGb.toFixed(1)} GB
                    </span>
                  </div>
                </div>
              </div>
            </section>

            {/* CARD 2: MODE-ADAPTIVE SERVER STORAGE */}
            {!isConnected ? (
              <section className="glass-panel-elevated rounded-2xl p-5 space-y-4 border border-violet-500/45 shadow-[0_0_24px_rgba(127,0,255,0.12)]">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl grad-violet text-white flex items-center justify-center shrink-0">
                    <Cloud className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      Free Cloud Library Sync &amp; Optional Server Storage
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      Sign in for free (no server required) to back up your Library, reading spot,
                      and bookmarks across reinstalls — or link a Home Server to stream &amp;
                      offload multi-GB manga and M4B audiobooks.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onOpenConnectModal}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-xl grad-violet text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-[0_6px_20px_rgba(127,0,255,0.34)] cursor-pointer active:scale-[0.985] transition-transform"
                >
                  <Zap className="w-4 h-4" />
                  <span>Sign in to Power of Simple</span>
                </button>
              </section>
            ) : (
              <>
                <section className="glass-panel-elevated rounded-2xl p-4 sm:p-5 space-y-3.5 border border-emerald-500/40">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-600 dark:text-[#00E676]">
                        <Server className="w-5 h-5" />
                      </div>
                      <div>
                        <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                          Home Server Drive
                        </h2>
                        <p className="text-xs font-mono-tech text-slate-500 dark:text-slate-400">
                          {session.mountPath}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-mono-tech font-semibold text-emerald-600 dark:text-[#00E676]">
                      {serverPct}%
                    </span>
                  </div>

                  <div className="h-2.5 rounded-full bg-slate-200 dark:bg-[#1B2040] overflow-hidden">
                    <div
                      className="h-full grad-emerald transition-all duration-500"
                      style={{ width: `${serverPct}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-xs font-mono-tech">
                    <span className="text-slate-800 dark:text-slate-200 font-semibold">
                      {serverUsedTb} TB used of {serverTotalTb} TB total
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {serverFreeTb} TB free
                    </span>
                  </div>
                </section>

                {/* Connected Storage Automation Toggles */}
                <section className="glass-panel rounded-2xl divide-y divide-slate-200 dark:divide-[#22263F]">
                  <div className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        Auto-Cache Active Books
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Keep currently reading titles pinned locally for instant offline paging
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.autoCacheActiveBooks}
                      onClick={() =>
                        onUpdateSettings({
                          autoCacheActiveBooks: !settings.autoCacheActiveBooks,
                        })
                      }
                      className={`w-12 h-7 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer ${
                        settings.autoCacheActiveBooks
                          ? 'bg-cyan-500 dark:bg-[#00F2FE]'
                          : 'bg-slate-300 dark:bg-[#2A3158]'
                      }`}
                    >
                      <span
                        className={`block w-6 h-6 rounded-full bg-white shadow-md transition-transform ${
                          settings.autoCacheActiveBooks ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        Auto-Offload Finished Manga
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Remove local CBZ copies once 100% read while keeping server archives intact
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.autoOffloadFinishedManga}
                      onClick={() =>
                        onUpdateSettings({
                          autoOffloadFinishedManga: !settings.autoOffloadFinishedManga,
                        })
                      }
                      className={`w-12 h-7 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer ${
                        settings.autoOffloadFinishedManga
                          ? 'bg-violet-500 dark:bg-[#A855F7]'
                          : 'bg-slate-300 dark:bg-[#2A3158]'
                      }`}
                    >
                      <span
                        className={`block w-6 h-6 rounded-full bg-white shadow-md transition-transform ${
                          settings.autoOffloadFinishedManga ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-[#00E676]" />
                      <span className="text-sm font-mono-tech font-semibold text-slate-800 dark:text-slate-100">
                        Sync status: {syncing ? 'Syncing...' : '100%'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleSync}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-cyan-500/60 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                      <span>Sync Now</span>
                    </button>
                  </div>
                </section>
              </>
            )}
          </div>

          {/* Right Pane: Expandable Local File & Cache Manager Tree */}
          <section className="glass-panel rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between pb-1 border-b border-slate-200 dark:border-[#22263F]">
              <div className="flex items-center gap-2">
                <Folder className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE]" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  On-Device File Manager
                </h2>
              </div>
              <span className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                {books.filter((b) => b.cachedLocally).length} local files
              </span>
            </div>

            <div className="space-y-2.5">
              {folders.map((folder) => {
                const Icon = folder.icon;
                const isOpen = !!expandedFolders[folder.key];
                return (
                  <div
                    key={folder.key}
                    className="rounded-xl bg-white/60 dark:bg-[#0D1122]/80 border border-slate-200 dark:border-[#22263F] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => toggleFolder(folder.key)}
                      className="w-full min-h-[48px] px-3.5 py-3 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-slate-100/70 dark:hover:bg-[#161B36]/80 transition-colors"
                    >
                      <div className="flex items-center gap-2.5">
                        {isOpen ? (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-400" />
                        )}
                        <Icon className={`w-4 h-4 ${folder.accent}`} />
                        <span className="text-sm font-semibold text-slate-900 dark:text-white">
                          {folder.label}
                        </span>
                      </div>
                      <span className="text-xs font-mono-tech font-semibold text-slate-600 dark:text-slate-300">
                        {folder.sizeText}
                      </span>
                    </button>

                    {isOpen && (
                      <div className="border-t border-slate-200 dark:border-[#1E2340] divide-y divide-slate-200/70 dark:divide-[#1A1F38]">
                        {folder.items.length === 0 ? (
                          <p className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                            No locally stored files in this category.
                          </p>
                        ) : (
                          folder.items.map((book) => (
                            <div
                              key={book.id}
                              className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs"
                            >
                              <button
                                type="button"
                                onClick={() => onOpenBook(book)}
                                className="min-w-0 text-left hover:text-cyan-600 dark:hover:text-[#00F2FE] transition-colors cursor-pointer"
                              >
                                <p className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                                  {book.title}
                                </p>
                                <p className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400">
                                  {book.format} · {book.sizeLabel}
                                </p>
                              </button>
                              <button
                                type="button"
                                onClick={() => onEvictCache(book.id)}
                                className="min-h-[32px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-[#2D3359] text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:border-rose-500/70 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                Remove
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
