import React, { useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  Headphones,
  Loader2,
  Server,
  Sparkles,
  WifiOff,
  XCircle,
} from 'lucide-react';
import type {
  PowerOfSimpleSession,
  SelfHostedServiceId,
  ServerServiceConfig,
  ServerServicesState,
  ServerServiceStatus,
} from '../types/nocturne';
import {
  DOWNLOADER_SERVICE_IDS,
  getEffectiveServiceStatus,
  getLatestServiceDiagnosticError,
  hasAnyConnectedDownloader,
  LIBRARY_SERVICE_IDS,
  normalizeServiceBaseUrl,
  SERVER_SERVICE_DEFINITIONS,
} from '../services/serverServices';

interface ServerServicesPanelProps {
  state: ServerServicesState;
  session: PowerOfSimpleSession | null;
  onUpdateService: (id: SelfHostedServiceId, patch: Partial<ServerServiceConfig>) => void;
  onTestService: (id: SelfHostedServiceId) => Promise<void>;
  onTogglePreferServerDownloaders: (enabled: boolean) => void;
  chapterPickStyle?: 'count' | 'individual';
  chapterDefaultCount?: number;
  onUpdateChapterBatchSettings?: (patch: {
    serverChapterPickStyle?: 'count' | 'individual';
    serverChapterDefaultCount?: number;
  }) => void;
}

function StatusBadge({
  status,
  latencyMs,
  viaHomeServer,
}: {
  status: ServerServiceStatus;
  latencyMs?: number;
  viaHomeServer?: boolean;
}) {
  if (status === 'connected') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono-tech font-bold bg-emerald-500/15 text-emerald-700 dark:text-[#00E676] border border-emerald-500/40 whitespace-nowrap shrink-0">
        <CheckCircle2 className="w-3 h-3" />
        <span>
          Connected
          {viaHomeServer ? ' · Home Server' : latencyMs ? ` · ${latencyMs}ms` : ''}
        </span>
      </span>
    );
  }
  if (status === 'unreachable') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono-tech font-bold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/40 whitespace-nowrap shrink-0">
        <XCircle className="w-3 h-3" />
        <span>Unreachable</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono-tech font-semibold bg-slate-200/80 dark:bg-[#192040] text-slate-600 dark:text-slate-400 border border-slate-300/70 dark:border-[#2C3560] whitespace-nowrap shrink-0">
      <WifiOff className="w-3 h-3" />
      <span>Not Configured</span>
    </span>
  );
}

export const ServerServicesPanel: React.FC<ServerServicesPanelProps> = ({
  state,
  session,
  onUpdateService,
  onTestService,
  onTogglePreferServerDownloaders,
  chapterPickStyle = 'count',
  chapterDefaultCount = 10,
  onUpdateChapterBatchSettings,
}) => {
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [testingIds, setTestingIds] = useState<Record<string, boolean>>({});
  const [showKeyIds, setShowKeyIds] = useState<Record<string, boolean>>({});

  const homeServerConfiguredIds = useMemo(() => {
    if (!session?.services) return null;
    return new Set(
      session.services
        .filter((s) => s.status === 'online')
        .map((s) => s.id.toLowerCase())
    );
  }, [session]);

  const anyDownloaderConnected = hasAnyConnectedDownloader(state, homeServerConfiguredIds);
  const bothShelfmarkAndReadarr =
    getEffectiveServiceStatus(state.services.shelfmark, homeServerConfiguredIds).status === 'connected' &&
    getEffectiveServiceStatus(state.services.readarr, homeServerConfiguredIds).status === 'connected';

  const handleToggleEnable = (id: SelfHostedServiceId) => {
    const current = state.services[id];
    const nextEnabled = !current.enabled;
    onUpdateService(id, {
      enabled: nextEnabled,
      status: !nextEnabled || !current.url.trim() ? 'not_configured' : current.status === 'unreachable' ? 'unreachable' : 'connected',
    });
    if (nextEnabled) {
      setExpandedCards((prev) => ({ ...prev, [id]: true }));
    }
  };

  const handleTest = async (id: SelfHostedServiceId) => {
    setTestingIds((prev) => ({ ...prev, [id]: true }));
    try {
      await onTestService(id);
    } finally {
      setTestingIds((prev) => ({ ...prev, [id]: false }));
    }
  };

  const renderServiceCard = (id: SelfHostedServiceId) => {
    const def = SERVER_SERVICE_DEFINITIONS[id];
    const cfg = state.services[id];
    const effective = getEffectiveServiceStatus(cfg, homeServerConfiguredIds);
    const liveDiag = getLatestServiceDiagnosticError(id);
    const hasDiagnosticWarning = Boolean(cfg.lastError || liveDiag);
    const isExpanded =
      expandedCards[id] ?? (cfg.enabled || effective.status === 'unreachable' || Boolean(liveDiag));
    const isTesting = Boolean(testingIds[id]);
    const showKey = Boolean(showKeyIds[id]);

    return (
      <div
        key={id}
        className={`rounded-2xl border transition-all overflow-hidden ${
          effective.status === 'connected'
            ? 'bg-white/75 dark:bg-[#10162F]/90 border-emerald-500/40 dark:border-[#00E676]/35'
            : effective.status === 'unreachable'
              ? 'bg-white/75 dark:bg-[#10162F]/90 border-rose-500/45'
              : 'bg-white/55 dark:bg-[#0D1124]/80 border-slate-200/85 dark:border-[#22263F]'
        }`}
      >
        {/* Card Header */}
        <div className="p-3.5 sm:p-4 flex items-start justify-between gap-3">
          <button
            type="button"
            onClick={() => setExpandedCards((prev) => ({ ...prev, [id]: !isExpanded }))}
            className="min-w-0 flex-1 text-left cursor-pointer group"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-cyan-700 dark:group-hover:text-[#00F2FE] transition-colors">
                {def.name}
              </span>
              <span className="px-1.5 py-0.5 rounded text-[10px] font-mono-tech font-semibold bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] border border-cyan-500/30">
                {def.mediaLabel}
              </span>
              <StatusBadge
                status={effective.status}
                latencyMs={cfg.latencyMs}
                viaHomeServer={effective.viaHomeServer}
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-snug">
              {def.description}
            </p>
          </button>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              role="switch"
              aria-checked={cfg.enabled || effective.viaHomeServer}
              aria-label={`Enable ${def.name}`}
              onClick={() => handleToggleEnable(id)}
              className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer ${
                cfg.enabled || effective.viaHomeServer
                  ? 'bg-emerald-500 dark:bg-[#00E676]'
                  : 'bg-slate-300 dark:bg-[#2A3158]'
              }`}
            >
              <span
                className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                  cfg.enabled || effective.viaHomeServer ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
            <button
              type="button"
              onClick={() => setExpandedCards((prev) => ({ ...prev, [id]: !isExpanded }))}
              aria-label={isExpanded ? `Collapse ${def.name}` : `Configure ${def.name}`}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
            >
              <ChevronDown
                className={`w-4 h-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
              />
            </button>
          </div>
        </div>

        {/* Expandable Config Body */}
        {isExpanded && (
          <div className="px-3.5 sm:px-4 pb-4 pt-2 border-t border-slate-200/70 dark:border-[#22263F] space-y-3 bg-slate-50/50 dark:bg-[#090D1C]/60">
            {effective.viaHomeServer && !cfg.url.trim() && (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/35 px-3 py-2 text-[11px] text-emerald-700 dark:text-[#00E676]">
                Auto-connected through your linked Home Server. Leave URL blank to keep using it, or enter a custom URL below to override.
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor={`svc-url-${id}`}
                  className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1"
                >
                  Server URL
                </label>
                <input
                  id={`svc-url-${id}`}
                  type="text"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={cfg.url}
                  onChange={(e) => {
                    const nextUrl = e.target.value;
                    onUpdateService(id, {
                      url: nextUrl,
                      enabled: nextUrl.trim().length > 0 ? true : cfg.enabled,
                      status: nextUrl.trim().length === 0 ? 'not_configured' : 'connected',
                      lastError: undefined,
                      lastStatusCode: undefined,
                      lastTargetUrl: undefined,
                    });
                  }}
                  onBlur={() => {
                    const trimmed = cfg.url.trim();
                    if (!trimmed) return;
                    const normalized = normalizeServiceBaseUrl(trimmed);
                    if (normalized && normalized !== cfg.url) {
                      onUpdateService(id, { url: normalized });
                    }
                  }}
                  placeholder={def.urlPlaceholder}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-white/85 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs font-mono-tech text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500 dark:focus:border-[#00F2FE]"
                />
              </div>

              <div>
                <label
                  htmlFor={`svc-key-${id}`}
                  className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1"
                >
                  {def.authLabel}
                </label>
                <div className="relative">
                  <input
                    id={`svc-key-${id}`}
                    type={showKey ? 'text' : 'password'}
                    value={cfg.apiKey}
                    onChange={(e) =>
                      onUpdateService(id, {
                        apiKey: e.target.value,
                        status:
                          cfg.enabled && cfg.url.trim()
                            ? 'connected'
                            : cfg.status,
                        lastError: undefined,
                        lastStatusCode: undefined,
                        lastTargetUrl: undefined,
                      })
                    }
                    placeholder={def.authPlaceholder}
                    className="w-full min-h-[40px] pl-3 pr-9 rounded-xl bg-white/85 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs font-mono-tech text-slate-900 dark:text-white focus:outline-none focus:border-cyan-500 dark:focus:border-[#00F2FE]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKeyIds((prev) => ({ ...prev, [id]: !showKey }))}
                    aria-label={showKey ? 'Hide key' : 'Show key'}
                    className="absolute inset-y-0 right-0 px-2.5 flex items-center text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                  >
                    {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>

            {hasDiagnosticWarning && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-3 py-2 space-y-1">
                {cfg.lastError && (
                  <p className="text-[11px] font-mono-tech text-rose-600 dark:text-rose-300 break-all">
                    {cfg.lastError}
                  </p>
                )}
                {liveDiag && (!cfg.lastError || !cfg.lastError.includes(liveDiag.error)) && (
                  <p className="text-[11px] font-mono-tech text-amber-700 dark:text-amber-300 break-all">
                    Last request: {liveDiag.method} {liveDiag.targetUrl} →{' '}
                    {liveDiag.statusCode > 0 ? `HTTP ${liveDiag.statusCode}` : 'Network/TLS Error'}:{' '}
                    {liveDiag.error}
                  </p>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                disabled={isTesting || (!cfg.url.trim() && !effective.viaHomeServer)}
                onClick={() => void handleTest(id)}
                className="min-h-[36px] px-3.5 py-1.5 rounded-xl border border-cyan-500/55 bg-cyan-500/12 text-cyan-700 dark:text-[#00F2FE] hover:bg-cyan-500/20 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
              >
                {isTesting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Activity className="w-3.5 h-3.5" />
                )}
                <span>{isTesting ? 'Testing...' : 'Test Connection'}</span>
              </button>

              {(cfg.url.trim() || cfg.apiKey.trim()) && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateService(id, {
                      enabled: false,
                      url: '',
                      apiKey: '',
                      status: 'not_configured',
                      latencyMs: undefined,
                      lastError: undefined,
                    })
                  }
                  className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400 hover:text-rose-500 cursor-pointer"
                >
                  Clear Config
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Section 1: Library & Reading Servers */}
      <section className="glass-panel-elevated rounded-2xl p-4 sm:p-5 space-y-3.5 border border-cyan-500/35">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE]" />
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Library &amp; Reading Servers
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Syncs titles you already own directly into your Library &amp; Audio tabs for reading, streaming, and progress sync.
            </p>
          </div>
          <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-mono-tech font-semibold bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] border border-cyan-500/30 shrink-0">
            <Headphones className="w-3 h-3" />
            <span>Populates Library</span>
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3">
          {LIBRARY_SERVICE_IDS.map((id) => renderServiceCard(id))}
        </div>
      </section>

      {/* Section 2: Search & Download Backends */}
      <section className="glass-panel-elevated rounded-2xl p-4 sm:p-5 space-y-3.5 border border-violet-500/35">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Download className="w-4 h-4 text-violet-600 dark:text-[#C084FC]" />
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Search &amp; Download Backends
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Used in Discover to offload new downloads to your server. Built-in standalone sources always stay available as fallbacks.
            </p>
          </div>
          <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-mono-tech font-semibold bg-violet-500/10 text-violet-700 dark:text-[#D8B4FE] border border-violet-500/30 shrink-0">
            <Server className="w-3 h-3" />
            <span>Used in Discover</span>
          </span>
        </div>

        {/* Prefer Server Downloaders Toggle */}
        <div className="rounded-xl p-3.5 bg-violet-500/[0.07] dark:bg-[#161936]/90 border border-violet-500/30 flex items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-violet-600 dark:text-[#D8B4FE] shrink-0" />
              <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                Prefer Server Downloaders
              </p>
              {anyDownloaderConnected && (
                <span className="px-1.5 py-0.5 rounded text-[9px] font-mono-tech font-bold bg-emerald-500/15 text-emerald-700 dark:text-[#00E676] border border-emerald-500/35">
                  Auto-enabled
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
              Auto-select connected server downloaders first in Discover. Turn off anytime to prefer built-in standalone sources without deleting your server config.
            </p>
            {bothShelfmarkAndReadarr && (
              <p className="text-[10px] font-mono-tech text-cyan-700 dark:text-[#00F2FE] pt-0.5">
                Priority: Shelfmark is preferred over Readarr by default.
              </p>
            )}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={state.preferServerDownloaders}
            aria-label="Prefer Server Downloaders"
            onClick={() => onTogglePreferServerDownloaders(!state.preferServerDownloaders)}
            className={`w-12 h-7 rounded-full p-0.5 transition-colors shrink-0 cursor-pointer ${
              state.preferServerDownloaders
                ? 'bg-violet-500 dark:bg-[#A855F7]'
                : 'bg-slate-300 dark:bg-[#2A3158]'
            }`}
          >
            <span
              className={`block w-6 h-6 rounded-full bg-white shadow transition-transform ${
                state.preferServerDownloaders ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3">
          {DOWNLOADER_SERVICE_IDS.map((id) => renderServiceCard(id))}
        </div>

        {/* Server Chapter Batching Default */}
        {onUpdateChapterBatchSettings && (
          <div className="rounded-xl p-3.5 bg-slate-50/80 dark:bg-[#11152E]/90 border border-slate-200 dark:border-[#252B4D] space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                  Send to Server Chapter Prompt
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Default selection when sending books, audiobooks, or manga to Suwayomi, Shelfmark, Readarr, or qBittorrent.
                </p>
              </div>
              <div className="inline-flex rounded-lg p-0.5 bg-slate-200/80 dark:bg-[#0A0E22] border border-slate-300/70 dark:border-[#252B4D]">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateChapterBatchSettings({ serverChapterPickStyle: 'count' })
                  }
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                    chapterPickStyle === 'count'
                      ? 'grad-violet text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  How Many
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateChapterBatchSettings({ serverChapterPickStyle: 'individual' })
                  }
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                    chapterPickStyle === 'individual'
                      ? 'grad-violet text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Pick Individual
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-mono-tech text-slate-500 dark:text-slate-400 mr-1">
                Default batch:
              </span>
              {[5, 10, 25, 50].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() =>
                    onUpdateChapterBatchSettings({ serverChapterDefaultCount: n })
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono-tech font-bold border cursor-pointer ${
                    chapterDefaultCount === n
                      ? 'bg-violet-500/20 border-violet-500 text-violet-700 dark:text-[#D8B4FE]'
                      : 'bg-white dark:bg-[#0D1126] border-slate-200 dark:border-[#252B4D] text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {n} ch
                </button>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
