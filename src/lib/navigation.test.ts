import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  getSettingsPillTabs,
  PRIMARY_NAV_TABS,
  resolveNavigationTarget,
} from './navigation';

describe('4-tab primary navigation & Settings nested routes', () => {
  it('exposes exactly 4 top-level tabs: Discover, Library, Audio, Settings', () => {
    assert.equal(PRIMARY_NAV_TABS.length, 4);
    assert.deepEqual(
      PRIMARY_NAV_TABS.map((t) => t.id),
      ['discover', 'library', 'audio', 'settings']
    );
    assert.deepEqual(
      PRIMARY_NAV_TABS.map((t) => t.label),
      ['Discover', 'Library', 'Audio', 'Settings']
    );
    assert.equal(
      PRIMARY_NAV_TABS.some((t) => (t.id as string) === 'queue'),
      false
    );
  });

  it('routes Queue and Stats destinations cleanly inside Settings', () => {
    assert.deepEqual(resolveNavigationTarget('settings:queue'), {
      tab: 'settings',
      settingsSubTab: 'queue',
    });
    assert.deepEqual(resolveNavigationTarget('queue'), {
      tab: 'settings',
      settingsSubTab: 'queue',
    });
    assert.deepEqual(resolveNavigationTarget('settings:stats'), {
      tab: 'settings',
      settingsSubTab: 'stats',
    });
    assert.deepEqual(resolveNavigationTarget('library'), {
      tab: 'library',
    });
  });

  it('includes Queue and Stats pills inside Settings navigation bar', () => {
    const withoutUpdates = getSettingsPillTabs(false);
    assert.deepEqual(
      withoutUpdates.map((t) => t.id),
      ['general', 'stats', 'queue', 'sources', 'storage', 'power-of-simple']
    );

    const withUpdates = getSettingsPillTabs(true);
    assert.deepEqual(
      withUpdates.map((t) => t.id),
      ['general', 'stats', 'queue', 'sources', 'storage', 'power-of-simple', 'updates']
    );
  });

  it('has zero broken links to removed top-level queue tab and uses 4-column mobile navbar', () => {
    const appSrc = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const navSrc = readFileSync(resolve(process.cwd(), 'src/components/NavigationShell.tsx'), 'utf8');
    const discoverSrc = readFileSync(resolve(process.cwd(), 'src/components/DiscoverScreen.tsx'), 'utf8');

    assert.equal(appSrc.includes("activeTab === 'queue'"), false);
    assert.equal(appSrc.includes("setActiveTab('queue')"), false);
    assert.equal(discoverSrc.includes("onNavigateTab('queue')"), false);
    assert.equal(navSrc.includes('grid-cols-4'), true);
    assert.equal(navSrc.includes('grid-cols-5'), false);
  });
});
