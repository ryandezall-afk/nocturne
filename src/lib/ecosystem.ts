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

// Public Supabase client config (RLS-protected; overridable via VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY)
const DEFAULT_SUPABASE_URL = 'https://uxbazomlsrvzqohlfylz.supabase.co';
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_g1BMoA8VwB8JWIwyNWzMnQ_u_ryhwui';

let cachedAccessToken: string | null = null;
let tokenSubscriptionInitialized = false;

function ensureEcosystemInitialized(): void {
  if (!isEcosystemConfigured()) {
    const envUrl = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env
      ?.VITE_SUPABASE_URL;
    const envKey = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env
      ?.VITE_SUPABASE_ANON_KEY;
    initEcosystem({
      supabaseUrl: envUrl?.trim() || DEFAULT_SUPABASE_URL,
      supabaseAnonKey: envKey?.trim() || DEFAULT_SUPABASE_PUBLISHABLE_KEY,
    });
  }
}

ensureEcosystemInitialized();

export function initNocturneEcosystem(): void {
  if (tokenSubscriptionInitialized) return;
  tokenSubscriptionInitialized = true;

  ensureEcosystemInitialized();
  if (!isEcosystemConfigured()) {
    return;
  }

  void getSession()
    .then((session) => {
      cachedAccessToken = session?.access_token ?? null;
    })
    .catch(() => {
      cachedAccessToken = null;
    });

  onAuthStateChange((_event, session) => {
    cachedAccessToken = session?.access_token ?? null;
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
