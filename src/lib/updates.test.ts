import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  compareSemver,
  isValidReleaseDownloadUrl,
  parseRelease,
  pickAssetForPlatform,
} from './updates';

describe('updates.ts version comparison, asset matching & URL validation', () => {
  it('compares semver strings with or without leading v and prerelease suffixes', () => {
    assert.equal(compareSemver('1.0.6', 'v1.0.6'), 0);
    assert.equal(compareSemver('v1.0.9', '1.0.9'), 0);
    assert.ok(compareSemver('1.0.7', '1.0.6') > 0);
    assert.ok(compareSemver('1.0.10', '1.0.9') > 0);
    assert.ok(compareSemver('1.1.0', '1.0.9') > 0);
    assert.ok(compareSemver('1.0.5', '1.0.6') < 0);
    assert.ok(compareSemver('2.0.0', '1.9.9') > 0);
    assert.equal(compareSemver('v1.2.0-beta.1', '1.2.0'), 0);
  });

  it('picks the exact Nocturne-android-arm64.apk over generic APKs and matches desktop assets', () => {
    const assets = [
      {
        name: 'Nocturne-universal-debug.apk',
        browser_download_url:
          'https://github.com/ryandezall-afk/nocturne/releases/download/v1.0.9/Nocturne-universal-debug.apk',
      },
      {
        name: 'Nocturne-android-arm64.apk',
        browser_download_url:
          'https://github.com/ryandezall-afk/nocturne/releases/download/v1.0.9/Nocturne-android-arm64.apk',
      },
      {
        name: 'Nocturne_1.0.9_x64-setup.exe',
        browser_download_url:
          'https://github.com/ryandezall-afk/nocturne/releases/download/v1.0.9/Nocturne_1.0.9_x64-setup.exe',
      },
      {
        name: 'Nocturne_1.0.9_aarch64.dmg',
        browser_download_url:
          'https://github.com/ryandezall-afk/nocturne/releases/download/v1.0.9/Nocturne_1.0.9_aarch64.dmg',
      },
      {
        name: 'Nocturne_1.0.9_amd64.AppImage',
        browser_download_url:
          'https://github.com/ryandezall-afk/nocturne/releases/download/v1.0.9/Nocturne_1.0.9_amd64.AppImage',
      },
    ];

    assert.equal(pickAssetForPlatform(assets, 'android')?.name, 'Nocturne-android-arm64.apk');
    assert.equal(pickAssetForPlatform(assets, 'windows')?.name, 'Nocturne_1.0.9_x64-setup.exe');
    assert.equal(pickAssetForPlatform(assets, 'macos')?.name, 'Nocturne_1.0.9_aarch64.dmg');
    assert.equal(pickAssetForPlatform(assets, 'linux')?.name, 'Nocturne_1.0.9_amd64.AppImage');
    assert.equal(pickAssetForPlatform(assets, 'ios'), null);

    // Falls back to generic .apk when Nocturne-android-arm64.apk is absent
    const fallbackAssets = [
      {
        name: 'Nocturne-release.apk',
        browser_download_url:
          'https://github.com/ryandezall-afk/nocturne/releases/download/v1.0.9/Nocturne-release.apk',
      },
    ];
    assert.equal(pickAssetForPlatform(fallbackAssets, 'android')?.name, 'Nocturne-release.apk');
  });

  it('validates official Nocturne GitHub Releases download URLs strictly', () => {
    assert.equal(
      isValidReleaseDownloadUrl(
        'https://github.com/ryandezall-afk/nocturne/releases/download/v1.0.9/Nocturne-android-arm64.apk'
      ),
      true
    );
    assert.equal(
      isValidReleaseDownloadUrl(
        'https://github.com/ryandezall-afk/nocturne/releases/download/v1.0.9/Nocturne_1.0.9_x64-setup.exe'
      ),
      true
    );

    // Rejects non-HTTPS, wrong repo, empty path, whitespace, shell metacharacters, and control chars
    assert.equal(
      isValidReleaseDownloadUrl(
        'http://github.com/ryandezall-afk/nocturne/releases/download/v1.0.9/Nocturne-android-arm64.apk'
      ),
      false
    );
    assert.equal(
      isValidReleaseDownloadUrl(
        'https://github.com/other-user/nocturne/releases/download/v1.0.9/Nocturne-android-arm64.apk'
      ),
      false
    );
    assert.equal(
      isValidReleaseDownloadUrl('https://github.com/ryandezall-afk/nocturne/releases/download/'),
      false
    );
    assert.equal(
      isValidReleaseDownloadUrl(
        'https://github.com/ryandezall-afk/nocturne/releases/download/v1.0.9/app.apk;rm -rf /'
      ),
      false
    );
    assert.equal(
      isValidReleaseDownloadUrl(
        'https://github.com/ryandezall-afk/nocturne/releases/download/v1.0.9/app.apk\n'
      ),
      false
    );
  });

  it('parses a newer release with hasUpdate=true and up-to-date release with hasUpdate=false', () => {
    const release = {
      tag_name: 'v1.0.9',
      name: 'Nocturne v1.0.9',
      body: 'Metadata-first Discover search, security hardening, and native Android in-app updater.',
      published_at: '2026-12-15T00:00:00Z',
      html_url: 'https://github.com/ryandezall-afk/nocturne/releases/tag/v1.0.9',
      assets: [
        {
          name: 'Nocturne-android-arm64.apk',
          browser_download_url:
            'https://github.com/ryandezall-afk/nocturne/releases/download/v1.0.9/Nocturne-android-arm64.apk',
        },
      ],
    };

    const newer = parseRelease(release, 'v1.0.8', 'android');
    assert.ok(newer);
    assert.equal(newer.hasUpdate, true);
    assert.equal(newer.currentVersion, '1.0.8');
    assert.equal(newer.latestVersion, '1.0.9');
    assert.equal(newer.assetName, 'Nocturne-android-arm64.apk');
    assert.equal(isValidReleaseDownloadUrl(newer.downloadUrl), true);

    const same = parseRelease(release, '1.0.9', 'android');
    assert.ok(same);
    assert.equal(same.hasUpdate, false);
  });
});
