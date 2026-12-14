import { fetch as tauriFetch } from '@tauri-apps/plugin-http';

export function isTauriNative(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Uses Tauri's native Rust HTTP client when running as a native app (bypassing
 * WebView CORS restrictions for OPDS feeds, direct EPUB/CBZ downloads, and
 * source reachability checks), and falls back to browser fetch otherwise.
 */
export async function nativeFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  if (isTauriNative()) {
    return tauriFetch(input, init);
  }
  return window.fetch(input, init);
}
