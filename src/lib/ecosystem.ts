import {
  addNocturneBookmark,
  claimQrSignInSession,
  createQrSignInSession,
  deleteNocturneBookmark,
  deleteNocturneLibraryItem,
  fetchNocturneLibrary,
  getAccessToken,
  getConnectionDetails,
  getConnectionState,
  getLinkedServers,
  getPrimaryServer,
  getProfile,
  getSession,
  initEcosystem,
  isEcosystemConfigured,
  listNocturneBookmarks,
  listNocturneProgress,
  loadSyncedNocturneSources,
  normalizeServerUrl,
  onAuthStateChange,
  parseEcosystemQrPayload,
  probeServerHealth,
  removeUserServer,
  saveSyncedNocturneSources,
  serverFetch,
  signIn,
  signOut,
  signUp,
  syncNocturneLibrary,
  syncPreferences,
  updateProfile,
  upsertNocturneLibraryItem,
  upsertNocturneProgress,
  upsertUserServer,
  type EcosystemConnectionDetails,
  type EcosystemConnectionState,
  type EcosystemProfile,
  type EcosystemTextSize,
  type EcosystemThemePreference,
  type NocturneBookmark,
  type NocturneLibraryItem,
  type NocturneProgress,
  type QrSignInSessionResult,
  type Session,
  type UpsertNocturneLibraryItemInput,
  type UserServer,
} from '@pos/ecosystem-core';

import { nativeFetch } from './nativeFetch';

const CUSTOM_SUPABASE_STORAGE_KEY = 'nocturne.custom_supabase.v1';

export interface CustomSupabaseConfig {
  useCustomServer: boolean;
  customSupabaseUrl: string;
  customSupabaseAnonKey: string;
}

let cachedAccessToken: string | null = null;
let unsubscribeAuthListener: (() => void) | null = null;

export function getCustomSupabaseConfig(): CustomSupabaseConfig {
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(CUSTOM_SUPABASE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CustomSupabaseConfig>;
        return {
          useCustomServer: Boolean(parsed.useCustomServer),
          customSupabaseUrl: typeof parsed.customSupabaseUrl === 'string' ? parsed.customSupabaseUrl.trim() : '',
          customSupabaseAnonKey:
            typeof parsed.customSupabaseAnonKey === 'string' ? parsed.customSupabaseAnonKey.trim() : '',
        };
      }
    } catch {
      // ignore storage errors
    }
  }
  return { useCustomServer: false, customSupabaseUrl: '', customSupabaseAnonKey: '' };
}

function saveCustomSupabaseConfig(config: CustomSupabaseConfig): void {
  const clean: CustomSupabaseConfig = {
    useCustomServer: Boolean(config.useCustomServer),
    customSupabaseUrl: config.customSupabaseUrl.trim(),
    customSupabaseAnonKey: config.customSupabaseAnonKey.trim(),
  };
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(CUSTOM_SUPABASE_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // ignore storage errors
    }
  }
}

function resolveActiveSupabaseCredentials(): { supabaseUrl: string; supabaseAnonKey: string } {
  const custom = getCustomSupabaseConfig();
  if (custom.useCustomServer && custom.customSupabaseUrl && custom.customSupabaseAnonKey) {
    return {
      supabaseUrl: custom.customSupabaseUrl.replace(/\/+$/, ''),
      supabaseAnonKey: custom.customSupabaseAnonKey,
    };
  }
  return {
    supabaseUrl: import.meta.env?.VITE_SUPABASE_URL?.trim() || '',
    supabaseAnonKey: import.meta.env?.VITE_SUPABASE_ANON_KEY?.trim() || '',
  };
}

function attachTokenSubscription(): void {
  if (unsubscribeAuthListener) {
    unsubscribeAuthListener();
    unsubscribeAuthListener = null;
  }
  if (!isEcosystemConfigured()) {
    cachedAccessToken = null;
    return;
  }
  void getSession()
    .then((session) => {
      cachedAccessToken = session?.access_token ?? null;
    })
    .catch(() => {
      cachedAccessToken = null;
    });

  unsubscribeAuthListener = onAuthStateChange((_event, session) => {
    cachedAccessToken = session?.access_token ?? null;
  });
}

function ensureEcosystemInitialized(forceReinit = false): void {
  if (forceReinit || !isEcosystemConfigured()) {
    const { supabaseUrl, supabaseAnonKey } = resolveActiveSupabaseCredentials();
    if (!supabaseUrl || !supabaseAnonKey) {
      return;
    }
    initEcosystem({
      supabaseUrl,
      supabaseAnonKey,
      fetch: nativeFetch,
    });
  }
}

ensureEcosystemInitialized(false);

export function initNocturneEcosystem(): void {
  ensureEcosystemInitialized(false);
  attachTokenSubscription();
}

export async function applyCustomSupabaseConfig(config: CustomSupabaseConfig): Promise<void> {
  try {
    await signOut();
  } catch {
    // ignore sign-out errors when switching servers
  }
  cachedAccessToken = null;
  saveCustomSupabaseConfig(config);
  ensureEcosystemInitialized(true);
  attachTokenSubscription();
}

export async function resetToOfficialCloud(): Promise<void> {
  const current = getCustomSupabaseConfig();
  await applyCustomSupabaseConfig({
    ...current,
    useCustomServer: false,
  });
}

export function getCachedEcosystemAccessToken(): string | null {
  return cachedAccessToken;
}

export function setCachedEcosystemAccessToken(token: string | null): void {
  cachedAccessToken = token;
}

export {
  addNocturneBookmark,
  claimQrSignInSession,
  createQrSignInSession,
  deleteNocturneBookmark,
  deleteNocturneLibraryItem,
  fetchNocturneLibrary,
  getAccessToken,
  getConnectionDetails,
  getConnectionState,
  getLinkedServers,
  getPrimaryServer,
  getProfile,
  getSession,
  initEcosystem,
  isEcosystemConfigured,
  listNocturneBookmarks,
  listNocturneProgress,
  loadSyncedNocturneSources,
  normalizeServerUrl,
  onAuthStateChange,
  parseEcosystemQrPayload,
  probeServerHealth,
  removeUserServer,
  saveSyncedNocturneSources,
  serverFetch,
  signIn,
  signOut,
  signUp,
  syncNocturneLibrary,
  syncPreferences,
  updateProfile,
  upsertNocturneLibraryItem,
  upsertNocturneProgress,
  upsertUserServer,
};

export type {
  EcosystemConnectionDetails,
  EcosystemConnectionState,
  EcosystemProfile,
  EcosystemTextSize,
  EcosystemThemePreference,
  NocturneBookmark,
  NocturneLibraryItem,
  NocturneProgress,
  QrSignInSessionResult,
  Session,
  UpsertNocturneLibraryItemInput,
  UserServer,
};
