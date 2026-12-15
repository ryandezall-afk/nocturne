import { fetch as tauriFetch } from '@tauri-apps/plugin-http';

export function isTauriNative(): boolean {
  return (
    typeof window !== 'undefined' &&
    ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
  );
}

/**
 * Uses Tauri's native Rust HTTP client when running inside Tauri (Android, iOS,
 * Windows, macOS, Linux) to bypass WebView CORS restrictions on external search
 * APIs, OPDS feeds, and direct EPUB/CBZ/MP3 downloads. Falls back to browser
 * window.fetch only when running on the web.
 */
export async function nativeFetch(
  input: RequestInfo | URL,
  init?: RequestInit & { connectTimeout?: number }
): Promise<Response> {
  if (isTauriNative()) {
    return tauriFetch(input, {
      connectTimeout: 15000,
      redirect: 'follow',
      ...init,
    });
  }
  return globalThis.fetch(input, { redirect: 'follow', ...init });
}

/**
 * Convenience wrapper around nativeFetch with an automatic AbortController timeout
 * so unreachable or slow external sources fail fast with a clear error.
 */
export async function nativeFetchWithTimeout(
  input: RequestInfo | URL,
  init?: RequestInit,
  timeoutMs = 12000
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init?.signal;
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener(
        'abort',
        () => controller.abort(externalSignal.reason),
        { once: true }
      );
    }
  }

  const timer = globalThis.setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`));
  }, timeoutMs);

  try {
    return await nativeFetch(input, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    globalThis.clearTimeout(timer);
  }
}
