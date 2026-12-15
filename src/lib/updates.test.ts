import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compareSemver, parseRelease, pickAssetForPlatform } from './updates';

describe('updates.ts version comparison & release parsing', () => {
  it('compares semver strings with or without leading v', () => {
    assert.equal(compareSemver('1.0.6', 'v1.0.6'), 0);
    assert.ok(compareSemver('1.0.7', '1.0.6') > 0);
    assert.ok(compareSemver('1.1.0', '1.0.9') > 0);
    assert.ok(compareSemver('1.0.5', '1.0.6') < 0);
    assert.ok(compareSemver('2.0.0', '1.9.9') > 0);
  });

  it('picks the right GitHub Release asset for Android and Desktop platforms', () => {
    const assets = [
      {
        name: 'Nocturne-android-arm64.apk',
        browser_download_url: 'https://github.com/ryandezall-afk/nocturne/releases/download/v1.0.7/Nocturne-android-arm64.apk',
      },
      {
        name: 'Nocturne_1.0.7_x64-setup.exe',
        browser_download_url: 'https://github.com/ryandezall-afk/nocturne/releases/download/v1.0.7/Nocturne_1.0.7_x64-setup.exe',
      },
      {
        name: 'Nocturne_1.0.7_aarch64.dmg',
        browser_download_url: 'https://github.com/ryandezall-afk/nocturne/releases/download/v1.0.7/Nocturne_1.0.7_aarch64.dmg',
      },
    ];

    assert.equal(pickAssetForPlatform(assets, 'android')?.name, 'Nocturne-android-arm64.apk');
    assert.equal(pickAssetForPlatform(assets, 'windows')?.name, 'Nocturne_1.0.7_x64-setup.exe');
    assert.equal(pickAssetForPlatform(assets, 'macos')?.name, 'Nocturne_1.0.7_aarch64.dmg');
    assert.equal(pickAssetForPlatform(assets, 'ios'), null);
  });

  it('parses a newer release with hasUpdate=true and up-to-date release with hasUpdate=false', () => {
    const release = {
      tag_name: 'v1.0.8',
      name: 'Nocturne v1.0.8',
      body: 'Added streaming and cloud library sync.',
      published_at: '2026-12-14T00:00:00Z',
      html_url: 'https://github.com/ryandezall-afk/nocturne/releases/tag/v1.0.8',
      assets: [
        {
          name: 'Nocturne-android-arm64.apk',
          browser_download_url: 'https://github.com/ryandezall-afk/nocturne/releases/download/v1.0.8/Nocturne-android-arm64.apk',
        },
      ],
    };

    const newer = parseRelease(release, '1.0.6', 'android');
    assert.ok(newer);
    assert.equal(newer.hasUpdate, true);
    assert.equal(newer.latestVersion, '1.0.8');
    assert.equal(newer.assetName, 'Nocturne-android-arm64.apk');

    const same = parseRelease(release, '1.0.8', 'android');
    assert.ok(same);
    assert.equal(same.hasUpdate, false);
  });
});
