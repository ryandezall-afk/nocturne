import React, { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  LogOut,
  QrCode,
  Server,
  ShieldCheck,
  Smartphone,
  UserPlus,
  Wifi,
  X,
} from 'lucide-react';
import { ClaimStatusResult, ConnectionMode, PowerOfSimpleSession } from '../types/nocturne';
import type { EcosystemConnectionState, QrSignInSessionResult } from '../lib/ecosystem';

interface PowerOfSimpleModalProps {
  open: boolean;
  connectionMode: ConnectionMode;
  ecosystemState: EcosystemConnectionState;
  accountEmail: string | null;
  session: PowerOfSimpleSession | null;
  unclaimedServer: { url: string; status: ClaimStatusResult } | null;
  onClose: () => void;
  onSignInCredentials: (payload: {
    serverUrl?: string;
    username: string;
    password: string;
  }) => Promise<void>;
  onSignUpCredentials: (payload: {
    serverUrl?: string;
    username: string;
    password: string;
  }) => Promise<void>;
  onSignInQr: (qrPayloadOrCode: string) => Promise<void>;
  onCreateQrSession: () => Promise<QrSignInSessionResult>;
  onLinkServer: (serverUrl: string) => Promise<void>;
  onClaimServer: (serverUrl: string) => Promise<void>;
  onSwitchToStandalone: () => Promise<void>;
  onOpenSettingsTab: () => void;
}

export const PowerOfSimpleModal: React.FC<PowerOfSimpleModalProps> = ({
  open,
  connectionMode,
  ecosystemState,
  accountEmail,
  session,
  unclaimedServer,
  onClose,
  onSignInCredentials,
  onSignUpCredentials,
  onSignInQr,
  onCreateQrSession,
  onLinkServer,
  onClaimServer,
  onSwitchToStandalone,
  onOpenSettingsTab,
}) => {
  const [authTab, setAuthTab] = useState<'signin' | 'signup' | 'qr'>('signin');
  const [serverUrl, setServerUrl] = useState(session?.serverUrl ?? '');
  const [email, setEmail] = useState(accountEmail ?? '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [qrInput, setQrInput] = useState('');
  const [generatedQr, setGeneratedQr] = useState<QrSignInSessionResult | null>(null);
  const [copiedQr, setCopiedQr] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const isConnected = connectionMode === 'connected' && !!session;
  const isCloudSynced = !isConnected && ecosystemState === 'cloud_synced';

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      if (authTab === 'signup') {
        await onSignUpCredentials({
          serverUrl: serverUrl.trim() || undefined,
          username: email.trim(),
          password,
        });
      } else {
        await onSignInCredentials({
          serverUrl: serverUrl.trim() || undefined,
          username: email.trim(),
          password,
        });
      }
      setPassword('');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQrClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qrInput.trim()) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await onSignInQr(qrInput.trim());
      setQrInput('');
      setAuthTab('signin');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to claim QR sign-in code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGenerateQr = async () => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const qr = await onCreateQrSession();
      setGeneratedQr(qr);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate QR sign-in session.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverUrl.trim()) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await onLinkServer(serverUrl.trim());
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to link Home Server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClaim = async (url: string) => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await onClaimServer(url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to claim server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDisconnect = async () => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      setGeneratedQr(null);
      await onSwitchToStandalone();
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyQr = async () => {
    if (!generatedQr) return;
    try {
      await navigator.clipboard.writeText(generatedQr.qrPayload);
      setCopiedQr(true);
      window.setTimeout(() => setCopiedQr(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 pt-safe pb-safe flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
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
              {isConnected
                ? 'Power of Simple · Connected'
                : isCloudSynced
                ? 'Power of Simple · Cloud Synced'
                : 'Sign in to Power of Simple'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {isConnected
                ? 'Cloud sync & Home Server active — manage QR sign-in or server link'
                : isCloudSynced
                ? 'Your library, progress, bookmarks & settings are synced for free. Link a Home Server anytime.'
                : 'No server required — sync your library for free, or link a Home Server anytime.'}
            </p>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl bg-rose-500/12 border border-rose-500/45 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-300">
            {errorMsg}
          </div>
        )}

        {unclaimedServer && (
          <div className="rounded-2xl bg-amber-500/12 border border-amber-500/50 p-3.5 space-y-2.5">
            <div className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Unclaimed Home Server Detected</p>
                <p className="text-[11px] opacity-90 mt-0.5">
                  {unclaimedServer.status.server_name || unclaimedServer.url} has not been claimed yet.
                  Claim it to bind it to your Power of Simple account.
                </p>
              </div>
            </div>
            {(isCloudSynced || isConnected) && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleClaim(unclaimedServer.url)}
                className="w-full min-h-[38px] px-3 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold cursor-pointer"
              >
                {submitting ? 'Claiming...' : 'Claim Home Server Now'}
              </button>
            )}
          </div>
        )}

        {isConnected && session ? (
          /* SERVER CONNECTED VIEW */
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
                  {session.tailscaleMeshActive ? 'Tailscale Mesh: Active' : 'Direct / LAN'}
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-violet-600 dark:text-[#C084FC]">
                  {session.services.filter((s) => s.status === 'online').length} Companion Services
                </span>
              </div>
            </div>

            {generatedQr && (
              <div className="rounded-2xl bg-white/80 dark:bg-[#0D1122] border border-cyan-500/45 p-4 text-center space-y-2.5">
                <div className="inline-block p-3 bg-white rounded-xl">
                  <QRCodeSVG value={generatedQr.qrPayload} size={156} />
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Scan in another Power of Simple app for instant Quick Phone Sign-In.
                </p>
                <button
                  type="button"
                  onClick={handleCopyQr}
                  className="inline-flex items-center gap-1.5 text-[11px] font-mono-tech text-cyan-700 dark:text-[#00F2FE] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copiedQr ? 'Copied pairing URI' : 'Copy pairing URI'}</span>
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5">
              <button
                type="button"
                disabled={submitting}
                onClick={handleGenerateQr}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-cyan-500/55 bg-cyan-500/10 text-xs font-semibold text-cyan-700 dark:text-[#00F2FE] flex items-center justify-center gap-2 cursor-pointer"
              >
                <QrCode className="w-4 h-4" />
                <span>{generatedQr ? 'Refresh Quick Phone Sign-In QR' : 'Show Quick Phone Sign-In QR'}</span>
              </button>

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
                <span>Sign Out &amp; Switch to Standalone</span>
              </button>
            </div>
          </div>
        ) : isCloudSynced ? (
          /* CLOUD SYNCED VIEW (SIGNED IN, NO REACHABLE HOME SERVER YET) */
          <div className="space-y-4">
            <div className="rounded-2xl bg-violet-500/10 border border-violet-500/45 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-bold text-violet-700 dark:text-[#D8B4FE]">
                <Cloud className="w-4 h-4" />
                <span>Signed in as {accountEmail || 'Power of Simple Member'}</span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                Free Cloud Sync is active: your Library, reading/listening progress, bookmarks,
                custom sources, and theme/text preferences stay backed up across devices, updates,
                and reinstalls. Linking a Home Server below is completely optional.
              </p>
            </div>

            <form onSubmit={handleLinkSubmit} className="space-y-2.5">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Link Home Server URL
              </label>
              <div className="flex gap-2">
                <input
                  type="url"
                  required
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="https://my-server.ts.net:8443"
                  className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs font-mono-tech text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] px-4 rounded-xl grad-violet text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Server className="w-4 h-4" />}
                  <span>Link</span>
                </button>
              </div>
            </form>

            {generatedQr && (
              <div className="rounded-2xl bg-white/80 dark:bg-[#0D1122] border border-cyan-500/45 p-4 text-center space-y-2.5">
                <div className="inline-block p-3 bg-white rounded-xl">
                  <QRCodeSVG value={generatedQr.qrPayload} size={156} />
                </div>
                <button
                  type="button"
                  onClick={handleCopyQr}
                  className="inline-flex items-center gap-1.5 text-[11px] font-mono-tech text-cyan-700 dark:text-[#00F2FE] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copiedQr ? 'Copied pairing URI' : 'Copy pairing URI'}</span>
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={handleGenerateQr}
                className="w-full min-h-[42px] px-4 rounded-xl border border-cyan-500/55 bg-cyan-500/10 text-xs font-semibold text-cyan-700 dark:text-[#00F2FE] flex items-center justify-center gap-2 cursor-pointer"
              >
                <QrCode className="w-4 h-4" />
                <span>{generatedQr ? 'Refresh Quick Phone Sign-In QR' : 'Generate Quick Phone Sign-In QR'}</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleDisconnect}
                className="w-full min-h-[42px] px-4 rounded-xl border border-amber-500/50 bg-amber-500/10 text-xs font-semibold text-amber-700 dark:text-amber-300 flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out &amp; Stay Standalone</span>
              </button>
            </div>
          </div>
        ) : (
          /* STANDALONE: SIGN IN / CREATE ACCOUNT / QUICK PHONE QR */
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#0D1122] border border-slate-300/70 dark:border-[#22263F]">
              {(
                [
                  { id: 'signin', label: 'Sign In' },
                  { id: 'signup', label: 'Create' },
                  { id: 'qr', label: 'QR Sign-In' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setAuthTab(tab.id);
                  }}
                  className={`min-h-[36px] rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    authTab === tab.id
                      ? 'bg-cyan-500/20 text-cyan-800 dark:text-[#00F2FE] border border-cyan-500/50'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {authTab === 'qr' ? (
              <form onSubmit={handleQrClaim} className="space-y-4">
                <div className="rounded-2xl bg-[#070913] border border-[#00F2FE]/50 p-4 text-center space-y-2">
                  <QrCode className="w-12 h-12 text-[#00F2FE] mx-auto" />
                  <p className="text-xs text-slate-300">
                    Open your Power of Simple app, generate a{' '}
                    <span className="font-semibold text-white">Quick Phone Sign-In</span> QR, and
                    paste the pairing URI or code below.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    QR Pairing URI or Code
                  </label>
                  <input
                    type="text"
                    required
                    value={qrInput}
                    onChange={(e) => setQrInput(e.target.value)}
                    placeholder="pos://ecosystem-signin?code=...&k=..."
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs font-mono-tech text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[44px] px-4 rounded-xl grad-emerald text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Smartphone className="w-4 h-4" />
                  )}
                  <span>Complete QR Sign-In</span>
                </button>
              </form>
            ) : (
              <form
                key={authTab}
                method="post"
                autoComplete="on"
                onSubmit={handleAuthSubmit}
                className="space-y-3"
              >
                <div>
                  <label htmlFor="nocturne-pos-email" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Email
                  </label>
                  <input
                    id="nocturne-pos-email"
                    name="email"
                    type="email"
                    inputMode="email"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                  />
                </div>

                <div>
                  <label htmlFor="nocturne-pos-password" className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="nocturne-pos-password"
                      name={authTab === 'signup' ? 'new-password' : 'password'}
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={authTab === 'signup' ? 'new-password' : 'current-password'}
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      required
                      minLength={authTab === 'signup' ? 8 : 6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={authTab === 'signup' ? 'At least 8 characters' : '••••••••••••'}
                      className="w-full min-h-[44px] pl-3.5 pr-10 rounded-xl bg-white/80 dark:bg-[#0D1122] border border-slate-300 dark:border-[#2D3359] text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#00F2FE]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      title={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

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

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[44px] px-4 py-2 rounded-xl grad-violet text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : authTab === 'signup' ? (
                    <UserPlus className="w-4 h-4" />
                  ) : (
                    <Wifi className="w-4 h-4" />
                  )}
                  <span>{authTab === 'signup' ? 'Create Ecosystem Account' : 'Sign In'}</span>
                </button>
              </form>
            )}

            {/* Two-Tier Benefits Breakdown */}
            <div className="space-y-2.5 pt-1">
              <div className="rounded-2xl bg-cyan-500/8 dark:bg-[#0D162C] border border-cyan-500/35 p-3.5 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-cyan-700 dark:text-[#00F2FE]">
                  <Cloud className="w-3.5 h-3.5 shrink-0" />
                  <span>Free Power of Simple Account (No Server Needed)</span>
                </div>
                <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  <li>• Automatic cloud backup &amp; sync of your Library, reading/listening progress, bookmarks, custom sources, and theme/text preferences.</li>
                  <li>• Keep your library and reading spot safe across phones, tablets, app updates, and reinstalls.</li>
                  <li>• One unified login across all Power of Simple ecosystem apps (with Quick Phone Sign-In QR).</li>
                </ul>
              </div>

              <div className="rounded-2xl bg-violet-500/8 dark:bg-[#17122E] border border-violet-500/35 p-3.5 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-violet-700 dark:text-[#D8B4FE]">
                  <Server className="w-3.5 h-3.5 shrink-0" />
                  <span>Add a Home Server (Optional Superpowers)</span>
                </div>
                <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  <li>• Stream massive M4B audiobooks &amp; manga from your Home Server (Audiobookshelf, Kavita / Komga) without filling phone storage.</li>
                  <li>• Unlock VPN-protected torrent &amp; private tracker downloads (Readarr, Prowlarr, qBittorrent behind ProtonVPN) 24/7.</li>
                  <li>• Offload finished downloads to your server&apos;s <span className="font-mono-tech">/mnt/media</span> drive automatically.</li>
                </ul>
              </div>
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Standalone mode always works with zero account. Sign in anytime to back up your
              library for free.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
