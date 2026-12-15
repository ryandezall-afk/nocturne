import { invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  detectDeviceOS,
  isNativeTauriApp,
  platformFeatures,
  type DeviceOS,
} from './platform';

export { isNativeTauriApp };

export const GITHUB_REPO = 'ryandezall-afk/nocturne';
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO}/releases/latest`;
export const CURRENT_APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.7';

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
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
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

interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
}

interface GitHubReleaseResponse {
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
    return assets.find((a) => lower(a.name).endsWith('.apk')) ?? null;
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
  const latestVersion = latestRaw.replace(/^v/i, '');
  const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
  const matched = pickAssetForPlatform(data.assets ?? [], platform);
  const releaseUrl = data.html_url || RELEASES_PAGE_URL;

  return {
    currentVersion,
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
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    markUpdateCheckCompleted();
    if (res.status === 404) {
      return {
        info: null,
        error:
          'Release check unavailable while the GitHub repository is Private (or no release has been published yet).',
      };
    }
    if (!res.ok) {
      return { info: null, error: `Update server returned HTTP ${res.status}.` };
    }
    const data = (await res.json()) as GitHubReleaseResponse;
    return { info: parseRelease(data) };
  } catch (err) {
    return {
      info: null,
      error: err instanceof Error ? err.message : 'Unable to reach GitHub Releases.',
    };
  }
}

export async function installUpdateInApp(info: AppUpdateInfo): Promise<{
  ok: boolean;
  message: string;
}> {
  if (!platformFeatures.supportsSelfUpdateUI()) {
    return {
      ok: false,
      message: 'App updates on this distribution channel are managed through your app store.',
    };
  }
  const filename = info.assetName || `Nocturne-v${info.latestVersion}`;

  // On Desktop Tauri (Windows / macOS), download directly into temp and launch the installer natively
  if (
    isNativeTauriApp() &&
    (info.platform === 'windows' || info.platform === 'macos') &&
    info.assetName
  ) {
    try {
      const msg = await invoke<string>('download_and_install_update', {
        url: info.downloadUrl,
        filename,
      });
      return { ok: true, message: msg };
    } catch {
      // Fall back to opening the direct release asset in the system browser below.
    }
  }

  // On Android / Linux / mobile native Tauri apps, hand off to system browser / download manager via plugin-opener
  if (isNativeTauriApp()) {
    try {
      await openUrl(info.downloadUrl);
      return {
        ok: true,
        message: info.assetName
          ? `Downloading ${info.assetName} in your browser — tap the notification to install in-place without losing data.`
          : `Opening latest release v${info.latestVersion}...`,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : `Failed to open download link for ${filename}.`,
      };
    }
  }

  // On Web, open the direct installer download in a new tab
  const opened = window.open(info.downloadUrl, '_blank', 'noopener,noreferrer');
  if (!opened) {
    window.location.assign(info.downloadUrl);
  }

  return {
    ok: true,
    message: info.assetName
      ? `Downloading ${info.assetName} — run the downloaded file to install.`
      : `Opening latest release v${info.latestVersion}...`,
  };
}
