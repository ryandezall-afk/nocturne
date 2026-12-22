export interface ShelfmarkProxyResponse<T = unknown> {
  ok: boolean;
  status_code: number;
  service?: string;
  data: T;
  error?: string;
}

export type ShelfmarkProxyFn = (
  serviceId: string,
  payload: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    path: string;
    params?: Record<string, unknown>;
    body?: unknown;
    contentType?: string;
  }
) => Promise<ShelfmarkProxyResponse<unknown> | null>;

export function describeProxyFailure(
  serviceName: string,
  resp: { ok: boolean; status_code: number; error?: string } | null
): string {
  if (!resp) return `${serviceName} unreachable`;
  const detailSuffix = resp.error ? `: ${resp.error}` : '';
  if (resp.status_code === 401 || resp.status_code === 403) {
    return `${serviceName} auth failed (HTTP ${resp.status_code})${detailSuffix}`;
  }
  if (resp.status_code === 404) {
    return `${serviceName} endpoint not found (HTTP 404)${detailSuffix}`;
  }
  if (resp.status_code === 502 || resp.status_code === 503 || resp.status_code === 504) {
    return `${serviceName} unreachable via Home Server (HTTP ${resp.status_code})${detailSuffix}`;
  }
  return `${serviceName} error (HTTP ${resp.status_code || 'network'})${detailSuffix}`;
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
  }
): Promise<Array<Record<string, unknown>>> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const author = options?.author?.trim();
  const endpoints: Array<{ path: string; params: Record<string, unknown>; isMetadata?: boolean }> = [
    { path: '/api/search', params: { query: trimmed } },
    { path: '/api/metadata/search', params: { query: trimmed }, isMetadata: true },
    {
      path: '/api/releases',
      params: author ? { query: trimmed, title: trimmed, author } : { query: trimmed },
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
    });

    if (resp?.ok) {
      if (isHtmlPayload(resp.data)) {
        htmlLoginDetected = true;
        lastFailure = {
          ok: false,
          status_code: resp.status_code,
          data: null,
          error: 'Returned HTML instead of JSON (login/auth may be enabled)',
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
            const relResp = await proxy('shelfmark', {
              method: 'GET',
              path: '/api/releases',
              params: { provider, id: metaId },
            });
            if (relResp?.ok && !isHtmlPayload(relResp.data)) {
              const releases = extractShelfmarkResultList(relResp.data);
              if (releases.length > 0) {
                return releases;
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
