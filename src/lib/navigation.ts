import type { TabId } from '../types/nocturne';

export type SettingsSubTab =
  | 'general'
  | 'stats'
  | 'queue'
  | 'sources'
  | 'storage'
  | 'power-of-simple'
  | 'updates';

export interface PrimaryTabConfig {
  id: TabId;
  label: string;
  accentClass: string;
  glowBar: string;
}

export const PRIMARY_NAV_TABS: readonly PrimaryTabConfig[] = [
  {
    id: 'discover',
    label: 'Discover',
    accentClass: 'text-cyan-600 dark:text-[#00F2FE]',
    glowBar: 'bg-[#00F2FE] shadow-[0_0_12px_#00F2FE]',
  },
  {
    id: 'library',
    label: 'Library',
    accentClass: 'text-violet-600 dark:text-[#C084FC]',
    glowBar: 'bg-[#A855F7] shadow-[0_0_12px_#A855F7]',
  },
  {
    id: 'audio',
    label: 'Audio',
    accentClass: 'text-emerald-600 dark:text-[#00E676]',
    glowBar: 'bg-[#00E676] shadow-[0_0_12px_#00E676]',
  },
  {
    id: 'settings',
    label: 'Settings',
    accentClass: 'text-pink-600 dark:text-[#FF007F]',
    glowBar: 'bg-[#FF007F] shadow-[0_0_12px_#FF007F]',
  },
] as const;

export interface NavigationTarget {
  tab: TabId;
  settingsSubTab?: SettingsSubTab;
}

export type AppNavDestination =
  | 'discover'
  | 'library'
  | 'audio'
  | 'settings'
  | 'queue'
  | 'settings:general'
  | 'settings:stats'
  | 'settings:queue'
  | 'settings:sources'
  | 'settings:storage'
  | 'settings:power-of-simple'
  | 'settings:updates';

/**
 * Resolves any navigation destination (including legacy `'queue'` links)
 * to a valid 4-tab primary route and optional nested Settings sub-tab.
 */
export function resolveNavigationTarget(destination: AppNavDestination): NavigationTarget {
  if (destination === 'queue' || destination === 'settings:queue') {
    return { tab: 'settings', settingsSubTab: 'queue' };
  }
  if (destination === 'settings:stats') {
    return { tab: 'settings', settingsSubTab: 'stats' };
  }
  if (destination === 'settings:general') {
    return { tab: 'settings', settingsSubTab: 'general' };
  }
  if (destination === 'settings:sources') {
    return { tab: 'settings', settingsSubTab: 'sources' };
  }
  if (destination === 'settings:storage') {
    return { tab: 'settings', settingsSubTab: 'storage' };
  }
  if (destination === 'settings:power-of-simple') {
    return { tab: 'settings', settingsSubTab: 'power-of-simple' };
  }
  if (destination === 'settings:updates') {
    return { tab: 'settings', settingsSubTab: 'updates' };
  }
  return { tab: destination };
}

export interface SettingsPillTab {
  id: SettingsSubTab;
  label: string;
}

export function getSettingsPillTabs(canSelfUpdate: boolean): SettingsPillTab[] {
  const tabs: SettingsPillTab[] = [
    { id: 'general', label: 'General' },
    { id: 'stats', label: 'Stats' },
    { id: 'queue', label: 'Queue' },
    { id: 'sources', label: 'Sources' },
    { id: 'storage', label: 'Storage' },
    { id: 'power-of-simple', label: 'Server' },
  ];
  if (canSelfUpdate) {
    tabs.push({ id: 'updates', label: 'Updates' });
  }
  return tabs;
}
