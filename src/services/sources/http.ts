import { nativeFetch } from '../../lib/nativeFetch';
import type { FileFormat } from '../../types/nocturne';

export const SEARCH_TIMEOUT_MS = 8000;
export const DOWNLOAD_TIMEOUT_MS = 30000;

export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

export const CHROME_ANDROID_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36';

export const IMAGE_ACCEPT_HEADER =
  'image/avif,image/webp,image/apng,image/*,*/*;q=0.8';

export class CloudflareBlockedError extends Error {
  readonly status: number;
  readonly url: string;

  constructor(url: string, status = 403, detail = 'Cloudflare / bot challenge detected') {
    super(`${detail} (${status}) at ${url}`);
    this.name = 'CloudflareBlockedError';
    this.status = status;
    this.url = url;
  }
}

export class SourceHttpError extends Error {
  readonly status: number;
  readonly url: string;

  constructor(url: string, status: number, statusText?: string) {
    super(`HTTP ${status}${statusText ? ` ${statusText}` : ''} at ${url}`);
    this.name = 'SourceHttpError';
    this.status = status;
    this.url = url;
  }
}

export interface HttpFetchOptions {
  method?: 'GET' | 'POST' | 'HEAD';
  headers?: Record<string, string>;
  body?: BodyInit | null;
  referer?: string;
  accept?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * Checks response status, headers, and optional body snippet for Cloudflare / bot challenges.
 */
export function isCloudflareChallenge(
  status: number,
  headers: Headers,
  bodySnippet = ''
): boolean {
  const cfMitigated = (headers.get('cf-mitigated') || '').toLowerCase();
  if (cfMitigated.includes('challenge')) return true;
  if (status === 403 || status === 503 || status === 429) {
    const server = (headers.get('server') || '').toLowerCase();
    const lower = bodySnippet.toLowerCase();
    if (
      lower.includes('just a moment...') ||
      lower.includes('checking your browser') ||
      lower.includes('cf-browser-verification') ||
      lower.includes('challenge-platform') ||
      lower.includes('attention required! | cloudflare') ||
      lower.includes('ddos-guard') ||
      (server.includes('cloudflare') && status === 403 && lower.includes('enable javascript'))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Shared Tauri-native / Web / Node HTTP fetch with realistic browser headers,
 * strict AbortSignal timeout, and Cloudflare challenge detection.
 */
export async function sourceFetch(
  url: string,
  options: HttpFetchOptions = {}
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? SEARCH_TIMEOUT_MS;
  const controller = new AbortController();
  const externalSignal = options.signal;

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = globalThis.setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  const headers: Record<string, string> = {
    'User-Agent': BROWSER_USER_AGENT,
    Accept:
      options.accept ||
      'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    ...(options.referer ? { Referer: options.referer } : {}),
    ...(options.headers || {}),
  };

  try {
    const res = await nativeFetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body,
      signal: controller.signal,
      connectTimeout: timeoutMs,
    });
    return res;
  } finally {
    globalThis.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Fetches text/HTML/XML with automatic mirror rotation when a primary domain
 * times out, fails DNS/TLS, or returns 5xx / 403.
 * Throws CloudflareBlockedError if all mirrors are Cloudflare-challenged.
 */
export async function fetchTextWithMirrors(
  domains: string[],
  pathBuilder: (domain: string) => string,
  options: HttpFetchOptions = {}
): Promise<{ text: string; url: string; domain: string; status: number; contentType: string }> {
  let lastError: unknown;
  let sawCloudflare = false;
  let lastUrl = '';

  for (const rawDomain of domains) {
    const domain = rawDomain.replace(/\/+$/, '');
    const url = pathBuilder(domain);
    lastUrl = url;

    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    try {
      const res = await sourceFetch(url, {
        ...options,
        referer: options.referer ?? `${domain}/`,
      });
      const contentType = res.headers.get('content-type') || '';
      const text = await res.text();

      if (isCloudflareChallenge(res.status, res.headers, text.slice(0, 4096))) {
        sawCloudflare = true;
        lastError = new CloudflareBlockedError(url, res.status);
        continue;
      }

      if (res.status === 403 || res.status >= 500) {
        lastError = new SourceHttpError(url, res.status, res.statusText);
        continue;
      }

      if (!res.ok) {
        lastError = new SourceHttpError(url, res.status, res.statusText);
        continue;
      }

      return { text, url, domain, status: res.status, contentType };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError' && options.signal?.aborted) {
        throw err;
      }
      if (err instanceof CloudflareBlockedError) {
        sawCloudflare = true;
      }
      lastError = err;
    }
  }

  if (sawCloudflare) {
    throw lastError instanceof CloudflareBlockedError
      ? lastError
      : new CloudflareBlockedError(lastUrl);
  }
  throw lastError instanceof Error ? lastError : new Error(`All mirrors failed for ${lastUrl}`);
}

/**
 * Fetches JSON with automatic mirror rotation and Cloudflare detection.
 */
export async function fetchJsonWithMirrors<T>(
  domains: string[],
  pathBuilder: (domain: string) => string,
  options: HttpFetchOptions = {}
): Promise<{ data: T; url: string; domain: string }> {
  const { text, url, domain } = await fetchTextWithMirrors(domains, pathBuilder, {
    ...options,
    accept: options.accept ?? 'application/json, text/plain;q=0.9, */*;q=0.8',
  });
  try {
    const data = JSON.parse(text) as T;
    return { data, url, domain };
  } catch {
    if (text.trimStart().startsWith('<')) {
      throw new Error(`Expected JSON from ${url}, received HTML/XML`);
    }
    throw new Error(`Invalid JSON response from ${url}`);
  }
}

/**
 * Validates downloaded binary bytes + Content-Type so an HTML error page
 * is NEVER saved as an .epub, .cbz, .pdf, .mp3, or .m4b.
 */
export function validateBinaryHead(
  headBytes: Uint8Array,
  contentType: string,
  format: FileFormat | string,
  totalSize?: number
): { valid: boolean; reason?: string } {
  const lowerCt = (contentType || '').toLowerCase();
  const fmt = String(format).toUpperCase();

  if (lowerCt.includes('text/html') || lowerCt.includes('application/xhtml+xml')) {
    return { valid: false, reason: `Server returned HTML (${contentType}) instead of ${fmt}` };
  }

  if (totalSize !== undefined && totalSize < 256) {
    return { valid: false, reason: `Downloaded ${fmt} file too small (${totalSize} bytes)` };
  }

  if (headBytes.length < 4) {
    return { valid: false, reason: `Empty response for ${fmt}` };
  }

  const headText = new TextDecoder('utf-8', { fatal: false })
    .decode(headBytes.slice(0, 64))
    .trimStart()
    .toLowerCase();
  if (
    headText.startsWith('<!doctype') ||
    headText.startsWith('<html') ||
    headText.startsWith('<?xml')
  ) {
    return { valid: false, reason: `Server returned HTML/XML instead of ${fmt}` };
  }

  if (fmt === 'EPUB' || fmt === 'CBZ') {
    const isZip = headBytes[0] === 0x50 && headBytes[1] === 0x4b; // 'PK'
    if (!isZip) {
      return { valid: false, reason: `Invalid ${fmt} header (expected ZIP/PK)` };
    }
  } else if (fmt === 'PDF') {
    const isPdf =
      headBytes[0] === 0x25 &&
      headBytes[1] === 0x50 &&
      headBytes[2] === 0x44 &&
      headBytes[3] === 0x46; // '%PDF'
    if (!isPdf) {
      return { valid: false, reason: 'Invalid PDF header (expected %PDF)' };
    }
  } else if (fmt === 'M4B') {
    const hasFtyp =
      headBytes.length >= 8 &&
      headBytes[4] === 0x66 &&
      headBytes[5] === 0x74 &&
      headBytes[6] === 0x79 &&
      headBytes[7] === 0x70;
    if (!hasFtyp && !lowerCt.includes('audio/') && !lowerCt.includes('video/mp4')) {
      return { valid: false, reason: 'Invalid M4B/MP4 container header' };
    }
  } else if (fmt === 'MP3') {
    const isId3 = headBytes[0] === 0x49 && headBytes[1] === 0x44 && headBytes[2] === 0x33;
    const isSync = headBytes[0] === 0xff && (headBytes[1] & 0xe0) === 0xe0;
    if (!isId3 && !isSync && !lowerCt.includes('audio/')) {
      return { valid: false, reason: 'Invalid MP3 audio header' };
    }
  }

  return { valid: true };
}

/**
 * Fetches a remote manga/cover image through Tauri's native HTTP client
 * (@tauri-apps/plugin-http via nativeFetch) with explicit Chrome Android
 * User-Agent, Referer, and Accept headers so image CDNs never return HTTP 403.
 * Returns a local `blob:` ObjectURL that the caller must revoke when done.
 */
function sniffImageMime(head: Uint8Array, fallbackType: string): string {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    head.length >= 4 &&
    head[0] === 0x89 &&
    head[1] === 0x50 &&
    head[2] === 0x4e &&
    head[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    head.length >= 12 &&
    head[0] === 0x52 &&
    head[1] === 0x49 &&
    head[2] === 0x46 &&
    head[3] === 0x46 &&
    head[8] === 0x57 &&
    head[9] === 0x45 &&
    head[10] === 0x42 &&
    head[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (head.length >= 3 && head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46) {
    return 'image/gif';
  }
  if (head.length >= 12 && head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70) {
    return 'image/avif';
  }
  return fallbackType.startsWith('image/') ? fallbackType : 'image/jpeg';
}

export async function fetchImageAsBlobUrl(
  imageUrl: string,
  referer?: string,
  options: { signal?: AbortSignal; timeoutMs?: number } = {}
): Promise<string> {
  const res = await sourceFetch(imageUrl, {
    method: 'GET',
    referer,
    accept: IMAGE_ACCEPT_HEADER,
    headers: { 'User-Agent': CHROME_ANDROID_USER_AGENT },
    timeoutMs: options.timeoutMs ?? DOWNLOAD_TIMEOUT_MS,
    signal: options.signal,
  });

  if (!res.ok) {
    throw new SourceHttpError(imageUrl, res.status, res.statusText);
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
    throw new SourceHttpError(
      imageUrl,
      res.status,
      `Expected image but received ${contentType}`
    );
  }

  const buf = await res.arrayBuffer();
  if (buf.byteLength === 0) {
    throw new SourceHttpError(imageUrl, res.status, 'Empty image response');
  }

  const mime = sniffImageMime(new Uint8Array(buf.slice(0, 16)), contentType.split(';')[0].trim());
  const blob = new Blob([buf], { type: mime });
  return URL.createObjectURL(blob);
}

/**
 * Performs a lightweight health check against a list of domains/URLs.
 */
export async function probeHealth(
  urls: string[],
  options: HttpFetchOptions = {}
): Promise<{ ok: boolean; latencyMs: number; statusText: string }> {
  const started = performance.now();
  let lastStatus = 'Unreachable';

  for (const url of urls) {
    try {
      const res = await sourceFetch(url, {
        ...options,
        method: options.method ?? 'GET',
        timeoutMs: options.timeoutMs ?? SEARCH_TIMEOUT_MS,
      });
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      const snippet = await res.text().then((t) => t.slice(0, 2048)).catch(() => '');
      if (isCloudflareChallenge(res.status, res.headers, snippet)) {
        lastStatus = `Cloudflare blocked (${res.status})`;
        continue;
      }
      if (res.ok) {
        return { ok: true, latencyMs, statusText: `OK (${res.status})` };
      }
      lastStatus = `HTTP ${res.status}`;
    } catch (err) {
      lastStatus = err instanceof Error ? err.message : 'Network error';
    }
  }

  return {
    ok: false,
    latencyMs: Math.max(1, Math.round(performance.now() - started)),
    statusText: lastStatus,
  };
}
