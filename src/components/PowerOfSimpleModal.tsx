import React, { useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  LogOut,
  QrCode,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Wifi,
  X,
} from 'lucide-react';
import { ConnectionMode, PowerOfSimpleSession } from '../types/nocturne';

interface PowerOfSimpleModalProps {
  open: boolean;
  connectionMode: ConnectionMode;
  session: PowerOfSimpleSession | null;
  onClose: () => void;
  onSignInCredentials: (payload: {
    serverUrl: string;
    username: string;
    password: string;
  }) => Promise<void>;
  onSignInQr: (token: string) => Promise<void>;
  onDemoQuickConnect: () => Promise<void>;
  onSwitchToStandalone: () => Promise<void>;
  onOpenSettingsTab: () => void;
}

export const PowerOfSimpleModal: React.FC<PowerOfSimpleModalProps> = ({
  open,
  connectionMode,
  session,
  onClose,
  onSignInCredentials,
  onSignInQr,
  onDemoQuickConnect,
  onSwitchToStandalone,
  onOpenSettingsTab,
}) => {
  const [serverUrl, setServerUrl] = useState(
    session?.serverUrl ?? 'https://nocturne.home.arpa:8443'
  );
  const [username, setUsername] = useState(session?.username ?? 'alex@home.arpa');
  const [password, setPassword] = useState('');
  const [qrMode, setQrMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onSignInCredentials({ serverUrl, username, password });
      setPassword('');
      setQrMode(false);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleQrPair = async () => {
    setSubmitting(true);
    try {
      await onSignInQr('pos_qr_pairing_8841');
      setQrMode(false);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoConnect = async () => {
    setSubmitting(true);
    try {
      await onDemoQuickConnect();
      setQrMode(false);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleDisconnect = async () => {
    setSubmitting(true);
    try {
      await onSwitchToStandalone();
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto glass-panel-elevated rounded-3xl p-5 sm:p-6 border border-cyan-500/45 shadow-[0_20px_60px_rgba(0,0,0,0.65)] space-y-5"
      >
        {/* Header with floating transparent Nocturne logo mark */}
        <div className="relative pt-1 text-center space-y-2.5">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="absolute top-0 right-0 min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          <img
            src="/nocturne-logo.png"
            alt="Nocturne"
            className="w-14 h-14 object-contain mx-auto drop-shadow-[0_0_16px_rgba(0,242,254,0.45)]"
          />

          <div className="px-6">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-tight">
              {connectionMode === 'connected'
                ? 'Power of Simple · Connected'
                : 'Sign in with Power of Simple'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {connectionMode === 'connected'
                ? 'Switch modes or inspect your Home Server session'
                : 'One session token unlocks Readarr, Audiobookshelf & VPN'}
            </p>
          </div>
        </div>

        {connectionMode === 'connected' && session ? (
          /* CONNECTED MODE SWITCHER */
          <div className="space-y-4">
            <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/45 p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs font-mono-tech">
                <span className="text-emerald-600 dark:text-[#00E676] font-bold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  Live · {session.serverName}
                </span>
                <span className="text-slate-500 dark:text-slate-300">
                  {session.latencyMs}ms
                </span>
              </div>
              <p className="text-xs font-mono-tech text-slate-600 dark:text-slate-300 truncate">
                {session.serverUrl}
              </p>
              <div className="flex flex-wrap gap-2 pt-1 text-[11px] font-mono-tech">
                <span className="text-cyan-700 dark:text-[#00F2FE]">
                  Tailscale Mesh: Active
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-violet-600 dark:text-[#C084FC]">
                  ProtonVPN Killswitch: Armed
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSettingsTab();
                }}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 dark:border-[#2D3359] bg-white/70 dark:bg-[#141933] text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2 hover:border-cyan-500 dark:hover:border-[#00F2FE] cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4 text-cyan-600 dark:text-[#00F2FE]" />
                <span>Manage Power of Simple Services</span>
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={handleDisconnect}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-amber-500/50 bg-amber-500/10 text-xs font-semibold text-amber-700 dark:text-amber-300 flex items-center justify-center gap-2 hover:bg-amber-500/20 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Switch to Standalone (On-Device)</span>
              </button>
            </div>
          </div>
        ) : qrMode ? (
          /* QUICK PHONE SIGN-IN QR SCANNER FLOW */
          <div className="space-y-4 text-center">
            <div className="relative w-52 h-52 mx-auto rounded-2xl bg-[#070913] border-2 border-[#00F2FE]/70 p-4 flex flex-col items-center justify-center overflow-hidden shadow-[0_0_28px_rgba(0,242,254,0.2)]">
              <div className="absolute inset-3 border border-dashed border-[#00F2FE]/50 rounded-xl" />
              <QrCode className="w-24 h-24 text-[#00F2FE]/90" />
              <p className="text-[10px] font-mono-tech text-[#00F2FE] mt-2">
                Scanning Power of Simple QR...
              </p>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300">
              Open your Power of Simple dashboard and tap{' '}
              <span className="font-semibold text-slate-900 dark:text-white">
                Quick Phone Sign-In
              </span>{' '}
              to issue a unified session token.
            </p>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setQrMode(false)}
                className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-[#2D3359] text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Use Password
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleQrPair}
                className="min-h-[44px] px-3 rounded-xl grad-emerald text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Smartphone className="w-4 h-4" />
                )}
                <span>Complete QR Pair</span>
              </button>
            </div>
          </div>
        ) : (
          /* UNIFIED CREDENTIAL SIGN-IN + QR + DEMO QUICK-CONNECT */
          <div className="space-y-4">
            {/* Instant Demo Quick-Connect Banner */}
            <button
              type="button"
              disabled={submitting}
              onClick={handleDemoConnect}
              className="w-full min-h-[48px] px-4 py-3 rounded-xl grad-emerald text-slate-950 font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-[0_6px_22px_rgba(0,230,118,0.3)] active:scale-[0.985] transition-transform cursor-pointer"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>Demo Quick-Connect (Home Server)</span>
            </button>

            <div className="flex items-center gap-3 text-[11px] font-mono-tech text-slate-400">
              <span className="flex-1 h-px bg-slate-200 dark:bg-[#22263F]" />
              <span>OR SIGN IN</span>
              <span className="flex-1 h-px bg-slate-200 dark:bg-[#22263F]" />
            </div>

            <form onSubmit={handleFormSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Home Server URL
                </label>
                <input
                  type="url"
                  required
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="https://nocturne.home.arpa:8443"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs font-mono-tech text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Username
                  </label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="alex@home.arpa"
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
                  onClick={() => setQrMode(true)}
                  className="min-h-[44px] px-3 py-2 rounded-xl border border-cyan-500/60 bg-cyan-500/10 text-cyan-700 dark:text-[#00F2FE] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <QrCode className="w-4 h-4" />
                  <span>Scan Power of Simple QR</span>
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] px-4 py-2 rounded-xl grad-violet text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Wifi className="w-4 h-4" />
                  )}
                  <span>Sign In</span>
                </button>
              </div>
            </form>

            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              No manual Readarr, Audiobookshelf, or qBittorrent API keys needed. One Power of
              Simple session token auto-provisions every server bridge.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
