import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  queryShelfmark,
  queueShelfmarkDownload,
  type ShelfmarkProxyFn,
} from './shelfmark';

describe('queryShelfmark', () => {
  it('falls back to /api/metadata/search and chains /api/releases with provider and id when /api/search fails', async () => {
    const calls: Array<{ path: string; params?: Record<string, unknown> }> = [];
    const proxy: ShelfmarkProxyFn = async (_svc, payload) => {
      calls.push({ path: payload.path, params: payload.params });
      if (payload.path === '/api/search') {
        return { ok: false, status_code: 404, data: null, error: 'Not Found' };
      }
      if (payload.path === '/api/metadata/search') {
        return {
          ok: true,
          status_code: 200,
          data: { books: [{ id: 'hc-42', provider: 'hardcover', title: 'Dune' }] },
        };
      }
      if (payload.path === '/api/releases' && payload.params?.provider === 'hardcover') {
        return {
          ok: true,
          status_code: 200,
          data: { releases: [{ id: 'rel-1', title: 'Dune.epub', format: 'epub' }] },
        };
      }
      return { ok: false, status_code: 400, data: null };
    };

    const res = await queryShelfmark('Dune', proxy, { author: 'Frank Herbert', resolveReleases: true });
    assert.equal(res.length, 1);
    assert.equal(res[0].id, 'rel-1');
    assert.deepEqual(
      calls.map((c) => c.path),
      ['/api/search', '/api/metadata/search', '/api/releases']
    );
    assert.deepEqual(calls[2].params, { provider: 'hardcover', id: 'hc-42' });
  });

  it('surfaces auth errors immediately on 401/403', async () => {
    const proxy: ShelfmarkProxyFn = async () => ({
      ok: false,
      status_code: 401,
      data: null,
      error: 'Unauthorized',
    });

    await assert.rejects(
      () => queryShelfmark('Dune', proxy),
      /Shelfmark auth failed \(HTTP 401\): Unauthorized/
    );
  });

  it('detects HTML login redirects returned with HTTP 200', async () => {
    const proxy: ShelfmarkProxyFn = async () => ({
      ok: true,
      status_code: 200,
      data: '<!DOCTYPE html><html><body>Login</body></html>',
    });

    await assert.rejects(
      () => queryShelfmark('Dune', proxy),
      /login\/auth may be enabled/
    );
  });

  it('throws the real failure message when every Shelfmark endpoint fails', async () => {
    const proxy: ShelfmarkProxyFn = async (_svc, payload) => ({
      ok: false,
      status_code: payload.path === '/api/releases' ? 400 : 502,
      data: null,
      error: payload.path === '/api/releases' ? 'Missing parameters' : 'Bad Gateway',
    });

    await assert.rejects(
      () => queryShelfmark('Dune', proxy),
      /Shelfmark error \(HTTP 400\): Missing parameters/
    );
  });
});

describe('queueShelfmarkDownload', () => {
  it('posts full Universal Mode release payload with source and source_id to /api/releases/download', async () => {
    const calls: Array<{ method?: string; path: string; body?: unknown }> = [];
    const proxy: ShelfmarkProxyFn = async (_svc, payload) => {
      calls.push({ method: payload.method, path: payload.path, body: payload.body });
      if (payload.method === 'POST' && payload.path === '/api/releases/download') {
        const body = payload.body as Record<string, unknown>;
        assert.equal(body.source, 'direct_download');
        assert.equal(body.source_id, 'aa-md5-999');
        assert.equal(body.content_type, 'ebook');
        return { ok: true, status_code: 200, data: { status: 'queued' } };
      }
      return { ok: false, status_code: 404, data: null };
    };

    const res = await queueShelfmarkDownload(proxy, {
      title: 'Dune',
      author: 'Frank Herbert',
      isAudio: false,
      shelfmarkId: 'aa-md5-999',
      shelfmarkSource: 'direct_download',
      shelfmarkSourceId: 'aa-md5-999',
      shelfmarkPayload: {
        source: 'direct_download',
        source_id: 'aa-md5-999',
        title: 'Dune',
        format: 'epub',
        download_url: 'https://example.invalid/dune.epub',
      },
    });

    assert.equal(res.ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].path, '/api/releases/download');
  });

  it('resolves Universal Mode metadata book via /api/releases before queueing audiobook download', async () => {
    const calls: Array<{ method?: string; path: string; params?: Record<string, unknown>; body?: unknown }> = [];
    const proxy: ShelfmarkProxyFn = async (_svc, payload) => {
      calls.push({
        method: payload.method,
        path: payload.path,
        params: payload.params,
        body: payload.body,
      });
      if (payload.method === 'GET' && payload.path === '/api/releases') {
        return {
          ok: true,
          status_code: 200,
          data: {
            releases: [
              {
                source: 'prowlarr',
                source_id: 'rel-audio-77',
                title: 'Project Hail Mary [M4B]',
                format: 'm4b',
                content_type: 'audiobook',
              },
            ],
          },
        };
      }
      if (payload.method === 'POST' && payload.path === '/api/releases/download') {
        return { ok: false, status_code: 404, data: { error: 'Not Found' } };
      }
      if (payload.method === 'POST' && payload.path === '/api/download/release') {
        const body = payload.body as Record<string, unknown>;
        assert.equal(body.source, 'prowlarr');
        assert.equal(body.source_id, 'rel-audio-77');
        assert.equal(body.content_type, 'audiobook');
        return { ok: true, status_code: 200, data: { queued: true } };
      }
      return { ok: false, status_code: 400, data: null };
    };

    const res = await queueShelfmarkDownload(proxy, {
      title: 'Project Hail Mary',
      author: 'Andy Weir',
      isAudio: true,
      shelfmarkId: 'hc-123',
      shelfmarkProvider: 'hardcover',
    });

    assert.equal(res.ok, true);
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.path}`),
      ['GET /api/releases', 'POST /api/releases/download', 'POST /api/download/release']
    );
  });

  it('surfaces real Shelfmark JSON error when download fails', async () => {
    const proxy: ShelfmarkProxyFn = async () => ({
      ok: false,
      status_code: 400,
      data: { error: 'Missing required field: source_id' },
    });

    const res = await queueShelfmarkDownload(proxy, {
      title: 'Dune',
      shelfmarkId: 'bad-id',
      shelfmarkSource: 'prowlarr',
      shelfmarkSourceId: 'bad-id',
    });

    assert.equal(res.ok, false);
    assert.match(res.detail, /Missing required field: source_id/);
  });
});
