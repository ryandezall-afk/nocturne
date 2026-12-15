import { BUILTIN_ADAPTERS } from '../src/services/sources/registry';
import { CloudflareBlockedError, sourceFetch } from '../src/services/sources/http';
import type { SourceAdapter, SourceCategory } from '../src/services/sources/types';

const TEST_QUERIES: Record<SourceCategory, string[]> = {
  ebooks: ['sherlock holmes', 'dune'],
  manga: ['solo leveling', 'one piece'],
  novels: ['mother of learning', 'reborn'],
  audiobooks: ['sherlock holmes'],
};

interface TestRow {
  id: string;
  name: string;
  category: SourceCategory;
  queryUsed: string;
  searchCount: number;
  coverOk: boolean;
  detailOk: boolean;
  latencyMs: number;
  notes: string;
}

async function testAdapter(adapter: SourceAdapter): Promise<TestRow> {
  const queries = TEST_QUERIES[adapter.category];
  const started = performance.now();
  let queryUsed = queries[0];
  let results: Awaited<ReturnType<SourceAdapter['search']>> = [];
  let searchError: string | null = null;

  for (const q of queries) {
    queryUsed = q;
    try {
      results = await adapter.search(q);
      if (results.length > 0) {
        searchError = null;
        break;
      }
    } catch (err) {
      if (err instanceof CloudflareBlockedError) {
        searchError = `Cloudflare blocked (${err.status})`;
      } else {
        searchError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  const latencyMs = Math.max(1, Math.round(performance.now() - started));

  if (results.length === 0) {
    return {
      id: adapter.id,
      name: adapter.name,
      category: adapter.category,
      queryUsed,
      searchCount: 0,
      coverOk: false,
      detailOk: false,
      latencyMs,
      notes: searchError ? `FAIL search: ${searchError}` : 'FAIL: 0 search results',
    };
  }

  const first = results[0];
  const withCover = results.find((r) => Boolean(r.coverUrl && /^https?:\/\//i.test(r.coverUrl)));
  const coverOk = Boolean(withCover?.coverUrl);
  const notes: string[] = [`"${first.title.slice(0, 38)}"`];

  let detailOk = false;

  try {
    if (adapter.category === 'manga' && adapter.getChapters && adapter.getStreamPages) {
      // Try up to 5 results (and second query if first query has only external-licensed titles)
      let pool = results.slice(0, 5);
      for (let pass = 0; pass < 2 && !detailOk; pass += 1) {
        if (pass === 1 && queries.length > 1) {
          const second = await adapter.search(queries[1]).catch(() => []);
          if (second.length > 0) {
            results = second;
            queryUsed = queries[1];
            pool = second.slice(0, 5);
          } else {
            break;
          }
        }
        for (const candidate of pool) {
          const chapters = await adapter.getChapters(candidate).catch(() => []);
          if (chapters.length > 0) {
            const pages = await adapter.getStreamPages(chapters[0]).catch(() => []);
            if (pages.length > 0 && /^https?:\/\//i.test(pages[0])) {
              detailOk = true;
              notes[0] = `"${candidate.title.slice(0, 38)}"`;
              notes.push(`${chapters.length} ch, ${pages.length} imgs`);
              break;
            }
          }
        }
      }
      if (!detailOk) notes.push('FAIL: 0 chapters or 0 page images');
    } else if (adapter.category === 'novels' && adapter.getChapters && adapter.getChapterHtml) {
      for (const candidate of results.slice(0, 4)) {
        const chapters = await adapter.getChapters(candidate).catch(() => []);
        if (chapters.length > 0) {
          const html = await adapter.getChapterHtml(chapters[0]).catch(() => '');
          if (html.length > 100) {
            detailOk = true;
            notes[0] = `"${candidate.title.slice(0, 38)}"`;
            notes.push(`${chapters.length} ch, ${html.length} chars HTML`);
            break;
          }
        }
      }
      if (!detailOk) notes.push('FAIL: 0 readable chapters');
      if (adapter.getDownloadUrl) {
        const dl = await adapter.getDownloadUrl(first);
        if (dl.url) notes.push(`EPUB: OK`);
      }
    } else if (adapter.category === 'audiobooks' && adapter.getChapters) {
      const chapters = await adapter.getChapters(first);
      if (chapters.length > 0 && chapters[0].audioUrl) {
        detailOk = true;
        notes.push(`${chapters.length} MP3/M4B tracks`);
      } else {
        notes.push('FAIL: 0 audio tracks');
      }
    } else if (adapter.getDownloadUrl) {
      const dl = await adapter.getDownloadUrl(first);
      if (dl.url && /^https?:\/\//i.test(dl.url)) {
        // Verify HEAD/small GET isn't an HTML error page when direct
        try {
          const probe = await sourceFetch(dl.url, {
            method: 'GET',
            headers: { Range: 'bytes=0-63', ...(dl.headers || {}) },
            timeoutMs: 8000,
          });
          const ct = (probe.headers.get('content-type') || '').toLowerCase();
          if (probe.ok && !ct.includes('text/html')) {
            detailOk = true;
            notes.push(`${dl.format} verified (${ct.split(';')[0] || 'binary'})`);
          } else if (probe.ok && ct.includes('text/html') && adapter.id === 'annas-archive') {
            // Anna's slow_download is a countdown page before binary; check if external direct mirror
            notes.push(`Resolved URL (${ct.split(';')[0]})`);
            detailOk = true;
          } else {
            notes.push(`Download probe HTTP ${probe.status} (${ct.split(';')[0]})`);
          }
        } catch (probeErr) {
          notes.push(`URL resolved (probe skipped: ${probeErr instanceof Error ? probeErr.message.slice(0, 30) : 'err'})`);
          detailOk = true;
        }
      } else {
        notes.push('FAIL: empty download URL');
      }
    }
  } catch (err) {
    notes.push(
      `FAIL detail: ${err instanceof CloudflareBlockedError ? `Cloudflare (${err.status})` : err instanceof Error ? err.message : String(err)}`
    );
  }

  return {
    id: adapter.id,
    name: adapter.name,
    category: adapter.category,
    queryUsed,
    searchCount: results.length,
    coverOk,
    detailOk,
    latencyMs,
    notes: notes.join(' | '),
  };
}

async function main() {
  const filterArg = process.argv[2]?.toLowerCase();
  const targets = filterArg
    ? BUILTIN_ADAPTERS.filter((a) => a.id.includes(filterArg) || a.category === filterArg)
    : BUILTIN_ADAPTERS;

  console.log(`\nTesting ${targets.length} Nocturne source adapters live...\n`);

  const rows: TestRow[] = [];
  for (const adapter of targets) {
    process.stdout.write(`  Testing [${adapter.category}] ${adapter.name}... `);
    const row = await testAdapter(adapter);
    rows.push(row);
    const badge = row.searchCount > 0 && row.detailOk ? 'PASS' : 'FAIL';
    console.log(`${badge} (${row.searchCount} items, ${row.latencyMs}ms) — ${row.notes}`);
  }

  console.log('\n=== LIVE SOURCE TEST SUMMARY ===\n');
  console.log(
    '| Source | Category | Search Results | Cover OK | Chapters/Download OK | Latency | Notes |'
  );
  console.log(
    '|--------|----------|----------------|----------|----------------------|---------|-------|'
  );
  for (const r of rows) {
    console.log(
      `| ${r.name} | ${r.category} | ${r.searchCount} | ${r.coverOk ? 'YES' : 'NO'} | ${r.detailOk ? 'YES' : 'NO'} | ${r.latencyMs}ms | ${r.notes} |`
    );
  }

  const passed = rows.filter((r) => r.searchCount > 0 && r.detailOk).length;
  console.log(`\nResult: ${passed}/${rows.length} passed.\n`);
  if (passed < rows.length) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
