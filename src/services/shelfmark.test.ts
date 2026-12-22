import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { queryShelfmark, type ShelfmarkProxyFn } from './shelfmark';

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
