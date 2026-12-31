import { sanitizeDiagnosticUrl } from './serverServices';

export interface ShelfmarkProxyResponse<T = unknown> {
  ok: boolean;
  status_code: number;
  service?: string;
  data: T;
  error?: string;
  target_url?: string;
}

export type ShelfmarkProxyFn = (
  serviceId: string,
  payload: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    path: string;
    params?: Record<string, unknown>;
    body?: unknown;
    contentType?: string;
    timeoutMs?: number;
  }
) => Promise<ShelfmarkProxyResponse<unknown> | null>;

export function describeProxyFailure(
  serviceName: string,
  resp: { ok: boolean; status_code: number; error?: string; target_url?: string } | null
): string {
  if (!resp) return `${serviceName} unreachable`;
  const urlSuffix = resp.target_url ? ` [${sanitizeDiagnosticUrl(resp.target_url)}]` : '';
  const detailSuffix = resp.error ? `: ${resp.error}` : '';
  if (resp.status_code === 401 || resp.status_code === 403) {
    return `${serviceName} auth failed (HTTP ${resp.status_code})${urlSuffix}${detailSuffix}`;
  }
  if (resp.status_code === 404) {
    return `${serviceName} endpoint not found (HTTP 404)${urlSuffix}${detailSuffix}`;
  }
  if (resp.status_code === 502 || resp.status_code === 503 || resp.status_code === 504) {
    return `${serviceName} unreachable via Home Server (HTTP ${resp.status_code})${urlSuffix}${detailSuffix}`;
  }
  return `${serviceName} error (HTTP ${resp.status_code || 'network'})${urlSuffix}${detailSuffix}`;
}

export function extractShelfmarkResultList(data: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(data)) {
    return data as Array<Record<string, unknown>>;
  }
  if (!data || typeof data !== 'object') return [];
  const obj = data as Record<string, unknown>;
  for (const key of ['books', 'results', 'releases', 'items']) {
    if (Array.isArray(obj[key])) {
      return obj[key] as Array<Record<string, unknown>>;
    }
  }
  return [];
}

function isHtmlPayload(data: unknown): boolean {
  return typeof data === 'string' && /^\s*</.test(data);
}

function extractResponseError(resp: ShelfmarkProxyResponse<unknown> | null): string | undefined {
  if (!resp) return undefined;
  if (resp.data && typeof resp.data === 'object') {
    const obj = resp.data as Record<string, unknown>;
    const candidate = obj.error ?? obj.detail ?? obj.message;
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  if (typeof resp.data === 'string' && resp.data.trim() && !isHtmlPayload(resp.data)) {
    const snippet = resp.data.trim();
    if (snippet.length <= 160) return snippet;
  }
  return resp.error;
}

function isShelfmarkCallSuccess(resp: ShelfmarkProxyResponse<unknown> | null): boolean {
  if (!resp?.ok) return false;
  if (isHtmlPayload(resp.data)) return false;
  if (resp.data && typeof resp.data === 'object' && !Array.isArray(resp.data)) {
    const obj = resp.data as Record<string, unknown>;
    if (obj.ok === false || obj.success === false) return false;
    if (typeof obj.error === 'string' && obj.error.trim().length > 0) return false;
  }
  return true;
}

/**
 * Query Shelfmark across Direct (/api/search), Universal Metadata (/api/metadata/search),
 * and Releases (/api/releases) endpoints, surfacing real HTTP/auth errors when all fail.
 */
export async function queryShelfmark(
  query: string,
  proxy: ShelfmarkProxyFn,
  options?: {
    author?: string;
    resolveReleases?: boolean;
    contentType?: 'ebook' | 'audiobook';
  }
): Promise<Array<Record<string, unknown>>> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const author = options?.author?.trim();
  const contentType = options?.contentType;
  const endpoints: Array<{ path: string; params: Record<string, unknown>; isMetadata?: boolean }> = [
    { path: '/api/search', params: { query: trimmed } },
    { path: '/api/metadata/search', params: { query: trimmed }, isMetadata: true },
    {
      path: '/api/releases',
      params: {
        query: trimmed,
        ...(author ? { title: trimmed, author } : {}),
        ...(contentType ? { content_type: contentType } : {}),
      },
    },
  ];

  let anySucceeded = false;
  let lastFailure: ShelfmarkProxyResponse<unknown> | null = null;
  let htmlLoginDetected = false;

  for (const ep of endpoints) {
    const resp = await proxy('shelfmark', {
      method: 'GET',
      path: ep.path,
      params: ep.params,
      timeoutMs: ep.path === '/api/releases' ? 15000 : 10000,
    });

    if (resp?.ok) {
      if (isHtmlPayload(resp.data)) {
        htmlLoginDetected = true;
        lastFailure = {
          ok: false,
          status_code: resp.status_code,
          data: null,
          error: 'Returned HTML instead of JSON (login/auth may be enabled)',
          target_url: resp.target_url,
        };
        continue;
      }

      anySucceeded = true;
      const list = extractShelfmarkResultList(resp.data);
      if (list.length > 0) {
        if (ep.isMetadata && options?.resolveReleases) {
          const first = list[0];
          const provider = String(first.provider ?? first.source ?? '').trim();
          const metaId = String(first.id ?? first.book_id ?? '').trim();
          if (provider && metaId) {
            const relParams: Record<string, unknown> = {
              provider,
              id: metaId,
              ...(contentType ? { content_type: contentType } : {}),
            };
            const relResp = await proxy('shelfmark', {
              method: 'GET',
              path: '/api/releases',
              params: relParams,
            });
            if (relResp?.ok && !isHtmlPayload(relResp.data)) {
              const releases = extractShelfmarkResultList(relResp.data);
              if (releases.length > 0) {
                return releases;
              }
            }
            if (contentType) {
              const fallbackRelResp = await proxy('shelfmark', {
                method: 'GET',
                path: '/api/releases',
                params: { provider, id: metaId },
              });
              if (fallbackRelResp?.ok && !isHtmlPayload(fallbackRelResp.data)) {
                const releases = extractShelfmarkResultList(fallbackRelResp.data);
                if (releases.length > 0) {
                  return releases;
                }
              }
            }
          }
        }
        return list;
      }
      continue;
    }

    lastFailure = resp;
    if (resp && (resp.status_code === 401 || resp.status_code === 403)) {
      throw new Error(describeProxyFailure('Shelfmark', resp));
    }
  }

  if (!anySucceeded) {
    if (htmlLoginDetected && lastFailure?.error) {
      throw new Error(`Shelfmark ${lastFailure.error}`);
    }
    throw new Error(describeProxyFailure('Shelfmark', lastFailure));
  }

  return [];
}

export interface QueueShelfmarkDownloadInput {
  title: string;
  author?: string;
  isAudio?: boolean;
  shelfmarkId?: string;
  shelfmarkSource?: string;
  shelfmarkSourceId?: string;
  shelfmarkProvider?: string;
  shelfmarkPayload?: Record<string, unknown>;
}

export interface QueueShelfmarkDownloadResult {
  ok: boolean;
  detail: string;
}

function isReleaseRecord(rec: Record<string, unknown> | undefined): boolean {
  if (!rec) return false;
  return Boolean(
    (typeof rec.source === 'string' && rec.source.trim()) ||
      (typeof rec.source_id === 'string' && rec.source_id.trim()) ||
      (typeof rec.download_url === 'string' && rec.download_url.trim())
  );
}

/**
 * Queues a book or audiobook download in Shelfmark across both Universal Mode
 * (POST /api/releases/download or /api/download/release with source + source_id)
 * and Direct Mode (GET /api/download?id=... or POST /api/download).
 */
export async function queueShelfmarkDownload(
  proxy: ShelfmarkProxyFn,
  input: QueueShelfmarkDownloadInput
): Promise<QueueShelfmarkDownloadResult> {
  const contentType: 'audiobook' | 'ebook' = input.isAudio ? 'audiobook' : 'ebook';
  const folderHint = input.isAudio ? '/audiobooks' : '/books';

  let payload: Record<string, unknown> | undefined = input.shelfmarkPayload
    ? { ...input.shelfmarkPayload }
    : undefined;
  let source = (
    input.shelfmarkSource ??
    (typeof payload?.source === 'string' ? payload.source : '')
  ).trim();
  let sourceId = (
    input.shelfmarkSourceId ??
    (typeof payload?.source_id === 'string' ? payload.source_id : '')
  ).trim();
  let directId = (
    input.shelfmarkId ??
    (typeof payload?.id === 'string' || typeof payload?.id === 'number' ? String(payload.id) : '') ??
    (typeof payload?.md5 === 'string' ? payload.md5 : '')
  ).trim();
  const provider = (
    input.shelfmarkProvider ??
    (typeof payload?.provider === 'string' ? payload.provider : '')
  ).trim();

  // If we only have a metadata record (provider + id, no source/source_id) or nothing at all,
  // resolve concrete downloadable releases from Shelfmark first.
  if (!source && !sourceId && provider && directId) {
    const relResp = await proxy('shelfmark', {
      method: 'GET',
      path: '/api/releases',
      params: { provider, id: directId, content_type: contentType },
    });
    const resolvedList =
      relResp?.ok && !isHtmlPayload(relResp.data) ? extractShelfmarkResultList(relResp.data) : [];
    const fallbackList =
      resolvedList.length > 0
        ? resolvedList
        : await (async () => {
            const r2 = await proxy('shelfmark', {
              method: 'GET',
              path: '/api/releases',
              params: { provider, id: directId },
            });
            return r2?.ok && !isHtmlPayload(r2.data) ? extractShelfmarkResultList(r2.data) : [];
          })();
    if (fallbackList.length > 0) {
      payload = { ...fallbackList[0] };
      source = String(payload.source ?? '').trim();
      sourceId = String(payload.source_id ?? payload.id ?? '').trim();
      directId = String(payload.id ?? payload.md5 ?? payload.source_id ?? directId).trim();
    }
  }

  if (!sourceId && !directId) {
    let matches: Array<Record<string, unknown>> = [];
    try {
      matches = await queryShelfmark(input.title, proxy, {
        author: input.author,
        resolveReleases: true,
        contentType,
      });
    } catch (err) {
      return {
        ok: false,
        detail: err instanceof Error ? err.message : 'Shelfmark search failed.',
      };
    }

    if (matches.length === 0) {
      return {
        ok: false,
        detail: `No matching Shelfmark release found for "${input.title}".`,
      };
    }

    const picked =
      matches.find((m) => {
        const fmt = String(m.format ?? m.extension ?? '').toUpperCase();
        const ct = String(m.content_type ?? m.media_type ?? '').toLowerCase();
        const itemIsAudio =
          fmt === 'M4B' || fmt === 'MP3' || fmt === 'M4A' || ct.includes('audio');
        return input.isAudio ? itemIsAudio : !itemIsAudio;
      }) ?? matches[0];

    payload = { ...picked };
    source = String(payload.source ?? '').trim();
    sourceId = String(payload.source_id ?? '').trim();
    directId = String(payload.id ?? payload.md5 ?? payload.source_id ?? '').trim();
  }

  const effectiveSourceId = sourceId || directId;
  const releaseBody: Record<string, unknown> = {
    ...(payload ?? {}),
    title: String(payload?.title ?? input.title),
    author: String(payload?.author ?? input.author ?? ''),
    content_type: contentType,
    ...(source ? { source } : {}),
    ...(effectiveSourceId ? { source_id: effectiveSourceId, id: directId || effectiveSourceId } : {}),
  };

  const hasUniversalRelease = Boolean(source && effectiveSourceId) || isReleaseRecord(payload);

  const attempts: Array<{
    method: 'GET' | 'POST';
    path: string;
    params?: Record<string, unknown>;
    body?: unknown;
  }> = hasUniversalRelease
    ? [
        { method: 'POST', path: '/api/releases/download', body: releaseBody },
        { method: 'POST', path: '/api/download/release', body: releaseBody },
        ...(directId ? [{ method: 'GET' as const, path: '/api/download', params: { id: directId } }] : []),
        { method: 'POST', path: '/api/download', body: releaseBody },
      ]
    : [
        ...(directId ? [{ method: 'GET' as const, path: '/api/download', params: { id: directId } }] : []),
        { method: 'POST', path: '/api/download', body: releaseBody },
        { method: 'POST', path: '/api/releases/download', body: releaseBody },
        { method: 'POST', path: '/api/download/release', body: releaseBody },
      ];

  let lastFailure: ShelfmarkProxyResponse<unknown> | null = null;
  let lastErrorMsg: string | undefined;

  for (const attempt of attempts) {
    const resp = await proxy('shelfmark', attempt);
    if (isShelfmarkCallSuccess(resp)) {
      return {
        ok: true,
        detail: `Sent to Shelfmark (${folderHint}) · Will appear in Library once imported`,
      };
    }
    if (resp?.ok && isHtmlPayload(resp.data)) {
      lastErrorMsg = 'Shelfmark returned HTML instead of JSON (login/auth may be enabled)';
      lastFailure = {
        ok: false,
        status_code: resp.status_code,
        data: null,
        error: lastErrorMsg,
      };
      continue;
    }
    lastFailure = resp;
    const extracted = extractResponseError(resp);
    if (extracted) lastErrorMsg = extracted;
    if (resp && (resp.status_code === 401 || resp.status_code === 403)) {
      return {
        ok: false,
        detail: describeProxyFailure('Shelfmark', {
          ok: false,
          status_code: resp.status_code,
          error: extracted,
          target_url: resp.target_url,
        }),
      };
    }
  }

  return {
    ok: false,
    detail: lastFailure
      ? describeProxyFailure('Shelfmark', {
          ok: false,
          status_code: lastFailure.status_code,
          error: lastErrorMsg ?? lastFailure.error,
          target_url: lastFailure.target_url,
        })
      : lastErrorMsg || 'Shelfmark failed to queue download.',
  };
}
