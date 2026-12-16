import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { nativeFetchWithTimeout } from './nativeFetch';
import {
  detectDeviceOS,
  isNativeTauriApp,
  platformFeatures,
  type DeviceOS,
} from './platform';
import { isSafeExternalHttpsUrl } from './sanitizeHtml';

export { isNativeTauriApp };

export const GITHUB_REPO = 'ryandezall-afk/nocturne';
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO}/releases/latest`;
export const RELEASE_DOWNLOAD_PREFIX = `https://github.com/${GITHUB_REPO}/releases/download/`;
export const CURRENT_APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.12';

const AUTO_CHECK_STORAGE_KEY = 'nocturne_last_update_check_v1';
const AUTO_CHECK_THROTTLE_MS = 6 * 60 * 60 * 1000; // 6 hours

export type DevicePlatform = DeviceOS;

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseTitle: string;
  releaseNotes: string;
  publishedAt: string | null;
  releaseUrl: string;
  downloadUrl: string;
  assetName: string | null;
  platform: DevicePlatform;
  platformLabel: string;
}

export type UpdateInstallStage =
  | 'idle'
  | 'downloading'
  | 'installing'
  | 'permission_required'
  | 'done'
  | 'error';

export interface UpdateInstallProgress {
  stage: UpdateInstallStage;
  progress?: number;
  message: string;
}

interface NativeAndroidUpdaterBridge {
  isAvailable?: () => boolean;
  downloadAndInstallApk?: (url: string, filename: string) => boolean;
}

interface AndroidUpdateEventPayload {
  stage?: string;
  progress?: number;
  message?: string;
}

declare global {
  interface Window {
    __NOCTURNE_ANDROID_UPDATER__?: NativeAndroidUpdaterBridge;
    __NOCTURNE_UPDATE_EVENT__?: (payload: AndroidUpdateEventPayload) => void;
  }
}

let cachedBundledVersion: string | null = null;

/**
 * Resolves the true bundled app version from Tauri's native app metadata when running
 * inside a native build, falling back cleanly to the Vite/package.json version.
 */
export async function getCurrentAppVersion(): Promise<string> {
  if (cachedBundledVersion) return cachedBundledVersion;
  if (isNativeTauriApp()) {
    try {
      const nativeVersion = (await getVersion())?.trim();
      if (nativeVersion) {
        cachedBundledVersion = nativeVersion.replace(/^v/i, '');
        return cachedBundledVersion;
      }
    } catch {
      // Fall back to build-time __APP_VERSION__
    }
  }
  return CURRENT_APP_VERSION.replace(/^v/i, '');
}

export function detectPlatform(): DevicePlatform {
  return detectDeviceOS();
}

export function platformDisplayName(platform: DevicePlatform): string {
  switch (platform) {
    case 'windows':
      return 'Windows PC';
    case 'macos':
      return 'Mac';
    case 'linux':
      return 'Linux';
    case 'android':
      return 'Android';
    case 'ios':
      return 'iPhone / iPad';
    default:
      return 'Device';
  }
}

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => {
        const parsed = parseInt(n, 10);
        return Number.isFinite(parsed) ? parsed : 0;
      });
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Strict validation matching `src-tauri/src/lib.rs` (`is_valid_release_url`) and
 * `MainActivity.kt` (`NocturneUpdaterBridge.isValidReleaseUrl`).
 */
export function isValidReleaseDownloadUrl(url: string): boolean {
  if (!url.startsWith(RELEASE_DOWNLOAD_PREFIX) || url.length <= RELEASE_DOWNLOAD_PREFIX.length) {
    return false;
  }
  for (let i = 0; i < url.length; i++) {
    const code = url.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  return !/[\s'"`$;|&<>\\]/.test(url);
}

export function shouldRunAutoUpdateCheck(now = Date.now()): boolean {
  try {
    const raw = localStorage.getItem(AUTO_CHECK_STORAGE_KEY);
    if (!raw) return true;
    const last = Number(raw);
    if (!Number.isFinite(last)) return true;
    return now - last >= AUTO_CHECK_THROTTLE_MS;
  } catch {
    return true;
  }
}

export function markUpdateCheckCompleted(now = Date.now()): void {
  try {
    localStorage.setItem(AUTO_CHECK_STORAGE_KEY, String(now));
  } catch {
    // ignore storage errors
  }
}

export interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
}

export interface GitHubReleaseResponse {
  tag_name?: string;
  name?: string;
  body?: string;
  published_at?: string;
  html_url?: string;
  assets?: GitHubReleaseAsset[];
}

export function pickAssetForPlatform(
  assets: GitHubReleaseAsset[],
  platform: DevicePlatform
): GitHubReleaseAsset | null {
  if (!assets.length) return null;
  const lower = (s: string) => s.toLowerCase();

  if (platform === 'windows') {
    return (
      assets.find((a) => lower(a.name).endsWith('.exe')) ??
      assets.find((a) => lower(a.name).endsWith('.msi')) ??
      null
    );
  }
  if (platform === 'macos') {
    return assets.find((a) => lower(a.name).endsWith('.dmg')) ?? null;
  }
  if (platform === 'linux') {
    return (
      assets.find((a) => lower(a.name).endsWith('.appimage')) ??
      assets.find((a) => lower(a.name).endsWith('.deb')) ??
      null
    );
  }
  if (platform === 'android') {
    return (
      assets.find((a) => lower(a.name) === 'nocturne-android-arm64.apk') ??
      assets.find((a) => lower(a.name).includes('arm64') && lower(a.name).endsWith('.apk')) ??
      assets.find((a) => lower(a.name).endsWith('.apk')) ??
      null
    );
  }
  if (platform === 'ios') {
    return null;
  }
  return null;
}

export function parseRelease(
  data: GitHubReleaseResponse,
  currentVersion = CURRENT_APP_VERSION,
  platformOverride?: DevicePlatform
): AppUpdateInfo | null {
  const latestRaw = data.tag_name;
  if (!latestRaw) return null;
  const platform = platformOverride ?? detectPlatform();
  const platformLabel = platformDisplayName(platform);
  const cleanCurrent = currentVersion.trim().replace(/^v/i, '');
  const latestVersion = latestRaw.trim().replace(/^v/i, '');
  const hasUpdate = compareSemver(latestVersion, cleanCurrent) > 0;
  const matched = pickAssetForPlatform(data.assets ?? [], platform);
  const releaseUrl = data.html_url || RELEASES_PAGE_URL;

  return {
    currentVersion: cleanCurrent,
    latestVersion,
    hasUpdate,
    releaseTitle: data.name || `v${latestVersion}`,
    releaseNotes: (data.body || '').trim() || 'Performance improvements, bug fixes, and UI polish.',
    publishedAt: data.published_at || null,
    releaseUrl,
    downloadUrl: matched?.browser_download_url || releaseUrl,
    assetName: matched?.name ?? null,
    platform,
    platformLabel,
  };
}

export async function checkForAppUpdate(): Promise<{
  info: AppUpdateInfo | null;
  error?: string;
}> {
  if (!platformFeatures.supportsSelfUpdateUI()) {
    return { info: null };
  }
  try {
    const currentVersion = await getCurrentAppVersion();
    const res = await nativeFetchWithTimeout(
      `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Nocturne-App/${currentVersion}`,
        },
      },
      15000
    );
    markUpdateCheckCompleted();
    if (res.status === 404) {
      return {
        info: null,
        error:
          'No published release found (or the GitHub repository is Private).',
      };
    }
    if (res.status === 403 || res.status === 429) {
      return {
        info: null,
        error:
          'GitHub API rate limit reached. Please try again in a few minutes.',
      };
    }
    if (!res.ok) {
      return { info: null, error: `Update server returned HTTP ${res.status}.` };
    }
    const data = (await res.json()) as GitHubReleaseResponse;
    const parsed = parseRelease(data, currentVersion);
    if (!parsed) {
      return { info: null, error: 'Latest GitHub Release is missing version metadata.' };
    }
    return { info: parsed };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : '';
    const isOffline =
      typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline) {
      return {
        info: null,
        error: 'You appear to be offline. Connect to the internet and try again.',
      };
    }
    return {
      info: null,
      error: rawMsg
        ? `Unable to check for updates: ${rawMsg}`
        : 'Unable to reach GitHub Releases. Check your internet connection.',
    };
  }
}

async function runAndroidNativeApkInstall(
  url: string,
  filename: string,
  onProgress?: (state: UpdateInstallProgress) => void
): Promise<{ ok: boolean; message: string }> {
  const bridge =
    typeof window !== 'undefined' ? window.__NOCTURNE_ANDROID_UPDATER__ : undefined;
  if (!bridge?.downloadAndInstallApk) {
    return { ok: false, message: 'ANDROID_BRIDGE_UNAVAILABLE' };
  }

  return new Promise((resolve) => {
    let settled = false;
    const cleanup = () => {
      if (typeof window !== 'undefined' && window.__NOCTURNE_UPDATE_EVENT__) {
        delete window.__NOCTURNE_UPDATE_EVENT__;
      }
      globalThis.clearTimeout(timeoutId);
    };
    const finish = (result: { ok: boolean; message: string }) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const timeoutId = globalThis.setTimeout(() => {
      const msg = 'APK download timed out. Opening download in your browser instead.';
      onProgress?.({ stage: 'error', message: msg });
      finish({ ok: false, message: msg });
    }, 5 * 60 * 1000);

    window.__NOCTURNE_UPDATE_EVENT__ = (payload: AndroidUpdateEventPayload) => {
      const stage = payload?.stage ?? '';
      const progress = typeof payload?.progress === 'number' ? payload.progress : undefined;
      const message = payload?.message || 'Updating Nocturne...';

      if (stage === 'downloading') {
        onProgress?.({ stage: 'downloading', progress, message });
        return;
      }
      if (stage === 'permission_required') {
        onProgress?.({ stage: 'permission_required', progress: 100, message });
        finish({ ok: true, message });
        return;
      }
      if (stage === 'installing') {
        onProgress?.({ stage: 'installing', progress: 100, message });
        finish({ ok: true, message });
        return;
      }
      if (stage === 'error') {
        onProgress?.({ stage: 'error', message });
        finish({ ok: false, message });
      }
    };

    onProgress?.({ stage: 'downloading', progress: 0, message: `Downloading ${filename}...` });
    try {
      const started = bridge.downloadAndInstallApk?.(url, filename);
      if (!started) {
        finish({ ok: false, message: 'Android updater rejected the download URL.' });
      }
    } catch (err) {
      finish({
        ok: false,
        message: err instanceof Error ? err.message : 'Android updater bridge failed.',
      });
    }
  });
}

export async function installUpdateInApp(
  info: AppUpdateInfo,
  onProgress?: (state: UpdateInstallProgress) => void
): Promise<{
  ok: boolean;
  message: string;
}> {
  if (!platformFeatures.supportsSelfUpdateUI()) {
    return {
      ok: false,
      message: 'App updates on this distribution channel are managed through your app store.',
    };
  }
  if (!isSafeExternalHttpsUrl(info.downloadUrl)) {
    const message = 'Blocked update download: release URL must use HTTPS.';
    onProgress?.({ stage: 'error', message });
    return { ok: false, message };
  }
  if (info.assetName && !isValidReleaseDownloadUrl(info.downloadUrl)) {
    const message =
      'Blocked update download: asset URL must come from official Nocturne GitHub Releases.';
    onProgress?.({ stage: 'error', message });
    return { ok: false, message };
  }

  const filename = info.assetName || `Nocturne-v${info.latestVersion}`;

  // 1. On Android Tauri, download APK natively with live progress and hand off to Android Package Installer
  if (
    isNativeTauriApp() &&
    info.platform === 'android' &&
    info.assetName &&
    isValidReleaseDownloadUrl(info.downloadUrl)
  ) {
    const androidRes = await runAndroidNativeApkInstall(info.downloadUrl, filename, onProgress);
    if (androidRes.ok) {
      return androidRes;
    }
    // Fall back cleanly to opening the release asset URL in the system browser below.
  }

  // 2. On Desktop Tauri (Windows / macOS), download directly into temp and launch the installer natively
  if (
    isNativeTauriApp() &&
    (info.platform === 'windows' || info.platform === 'macos') &&
    info.assetName &&
    isValidReleaseDownloadUrl(info.downloadUrl)
  ) {
    try {
      onProgress?.({
        stage: 'downloading',
        message: `Downloading ${filename}...`,
      });
      const msg = await invoke<string>('download_and_install_update', {
        url: info.downloadUrl,
        filename,
      });
      onProgress?.({ stage: 'installing', progress: 100, message: 'Opening installer...' });
      return { ok: true, message: msg };
    } catch {
      // Fall back to opening the direct release asset in the system browser below.
    }
  }

  // 3. Fallback for native Tauri apps (Android fallback / Linux): hand off to system browser via plugin-opener
  if (isNativeTauriApp()) {
    try {
      onProgress?.({ stage: 'installing', message: 'Opening installer...' });
      await openUrl(info.downloadUrl);
      const message = info.assetName
        ? `Downloading ${info.assetName} in your browser — tap the notification to install in-place without losing data.`
        : `Opening latest release v${info.latestVersion}...`;
      onProgress?.({ stage: 'done', progress: 100, message });
      return { ok: true, message };
    } catch (err) {
      const message =
        err instanceof Error ? err.message : `Failed to open download link for ${filename}.`;
      onProgress?.({ stage: 'error', message });
      return { ok: false, message };
    }
  }

  // 4. On Web, open the direct installer download in a new tab
  const opened = window.open(info.downloadUrl, '_blank', 'noopener,noreferrer');
  if (!opened) {
    window.location.assign(info.downloadUrl);
  }

  const message = info.assetName
    ? `Downloading ${info.assetName} — run the downloaded file to install.`
    : `Opening latest release v${info.latestVersion}...`;
  onProgress?.({ stage: 'done', progress: 100, message });
  return { ok: true, message };
}
