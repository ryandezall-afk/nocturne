import type { FileFormat, SearchSource } from '../../types/nocturne';
import {
  extractFirstTagText,
  extractSelfClosingOrOpenTags,
  extractTagContents,
  formatAuthorName,
  getAttr,
  resolveUrl,
  stripHtml,
} from './html';
import { probeHealth, SEARCH_TIMEOUT_MS, sourceFetch } from './http';
import type {
  ResolvedDownload,
  SourceAdapter,
  SourceCategory,
  SourceSearchResult,
} from './types';

function inferCategoryFromMediaTypes(mediaTypes: SearchSource['mediaTypes']): SourceCategory {
  if (mediaTypes.includes('manga')) return 'manga';
  if (mediaTypes.includes('audiobooks')) return 'audiobooks';
  if (mediaTypes.includes('light-novels')) return 'novels';
  return 'ebooks';
}

export function parseOpdsXml(
  xmlText: string,
  baseUrl: string,
  sourceId: string,
  sourceName: string,
  category: SourceCategory = 'ebooks'
): SourceSearchResult[] {
  const entries = [
    ...extractTagContents(xmlText, 'entry'),
    ...extractTagContents(xmlText, 'item'),
  ];
  const results: SourceSearchResult[] = [];

  for (let i = 0; i < Math.min(entries.length, 24); i += 1) {
    const entry = entries[i];
    const title = extractFirstTagText(entry, 'title');
    if (!title) continue;

    const authorBlock = extractTagContents(entry, 'author')[0] || '';
    const authorName =
      extractFirstTagText(authorBlock, 'name') ||
      stripHtml(authorBlock) ||
      extractFirstTagText(entry, 'dc:creator') ||
      sourceName;
    const author = formatAuthorName(authorName);

    const summary =
      extractFirstTagText(entry, 'summary') ||
      extractFirstTagText(entry, 'content') ||
      extractFirstTagText(entry, 'description') ||
      `Available via ${sourceName}.`;

    const linkTags = extractSelfClosingOrOpenTags(entry, 'link');
    let coverUrl: string | undefined;
    const downloads: Array<{
      url: string;
      format: FileFormat;
      score: number;
      qualityNote?: string;
    }> = [];

    for (const tag of linkTags) {
      const rel = (getAttr(tag, 'rel') || '').toLowerCase();
      const type = (getAttr(tag, 'type') || '').toLowerCase();
      const href = getAttr(tag, 'href');
      const absUrl = resolveUrl(href, baseUrl);
      if (!absUrl) continue;

      if (
        !coverUrl &&
        (rel.includes('image/thumbnail') ||
          rel.includes('opds-spec.org/image') ||
          type.startsWith('image/'))
      ) {
        coverUrl = absUrl;
        continue;
      }

      if (
        rel.includes('acquisition') ||
        type.includes('epub') ||
        type.includes('pdf') ||
        type.includes('cbz') ||
        type.includes('audio')
      ) {
        const lower = absUrl.toLowerCase();
        let format: FileFormat = 'EPUB';
        let score = 10;
        if (type.includes('epub') || lower.endsWith('.epub')) {
          format = 'EPUB';
          score = lower.includes('kepub') || lower.includes('advanced') ? 85 : 100;
        } else if (type.includes('cbz') || lower.endsWith('.cbz')) {
          format = 'CBZ';
          score = 90;
        } else if (type.includes('pdf') || lower.endsWith('.pdf')) {
          format = 'PDF';
          score = 70;
        } else if (type.includes('mpeg') || lower.endsWith('.mp3')) {
          format = 'MP3';
          score = 80;
        } else {
          continue;
        }
        downloads.push({
          url: absUrl,
          format,
          score,
          qualityNote: getAttr(tag, 'title') || `${format} Direct`,
        });
      }
    }

    // Skip navigation-only OPDS catalog entries with no acquisition links
    const isNavOnly =
      downloads.length === 0 &&
      linkTags.some((t) => (getAttr(t, 'type') || '').includes('profile=opds-catalog'));
    if (isNavOnly) continue;

    downloads.sort((a, b) => b.score - a.score);
    const primary = downloads[0];
    if (!primary) continue;

    const rawId = extractFirstTagText(entry, 'id') || `${sourceId}-${i}-${title}`;
    const safeId = `${sourceId}-${rawId.replace(/[^a-zA-Z0-9_-]/g, '').slice(-32) || i}`;
    const published =
      extractFirstTagText(entry, 'published') ||
      extractFirstTagText(entry, 'dc:issued') ||
      extractFirstTagText(entry, 'updated');
    const yearMatch = published.match(/\b(1[5-9]\d{2}|20\d{2})\b/);

    results.push({
      id: safeId,
      sourceId,
      sourceName,
      title,
      author,
      category,
      kind:
        primary.format === 'CBZ'
          ? 'manga'
          : primary.format === 'MP3' || primary.format === 'M4B'
            ? 'audiobook'
            : 'book',
      format: primary.format,
      coverUrl,
      synopsis: summary.slice(0, 280),
      year: yearMatch ? Number(yearMatch[1]) : 0,
      sizeLabel: primary.format === 'PDF' ? '4.0 MB' : primary.format === 'CBZ' ? '28 MB' : '1.4 MB',
      sizeMb: primary.format === 'PDF' ? 4.0 : primary.format === 'CBZ' ? 28 : 1.4,
      downloadUrl: primary.url,
      alternateDownloads: downloads.slice(1).map((d) => ({
        url: d.url,
        format: d.format,
        qualityNote: d.qualityNote,
      })),
    });
  }

  return results;
}

/**
 * Builds a runtime SourceAdapter for user-added Custom OPDS or Custom Direct sites.
 */
export function createCustomSourceAdapter(source: SearchSource): SourceAdapter {
  const category = inferCategoryFromMediaTypes(source.mediaTypes);
  const isOpds = source.protocol === 'OPDS';

  const buildSearchUrl = (query: string): string => {
    const trimmed = query.trim();
    if (trimmed && source.searchUrlTemplate) {
      return source.searchUrlTemplate
        .replace(/\{query\}/gi, encodeURIComponent(trimmed))
        .replace(/\{searchTerms\}/gi, encodeURIComponent(trimmed));
    }
    if (trimmed && !source.url.includes('?')) {
      return `${source.url}${source.url.endsWith('/') ? '' : '/'}?q=${encodeURIComponent(trimmed)}`;
    }
    return source.url;
  };

  return {
    id: source.id,
    name: source.name,
    subtitle: source.subtitle,
    category,
    adapterType: isOpds ? 'opds' : 'html_scraper',
    defaultEnabled: source.enabled,
    baseUrl: source.url,

    async search(query, signal) {
      const targetUrl = buildSearchUrl(query);
      if (!/^https?:\/\//i.test(targetUrl)) return [];

      const res = await sourceFetch(targetUrl, {
        signal,
        timeoutMs: SEARCH_TIMEOUT_MS,
        accept: isOpds
          ? 'application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8'
          : 'application/json, application/atom+xml, text/html;q=0.9, */*;q=0.8',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const ct = (res.headers.get('content-type') || '').toLowerCase();
      const body = await res.text();
      const trimmedBody = body.trimStart();

      // Strictly route XML/OPDS only to OPDS parser
      if (
        ct.includes('xml') ||
        ct.includes('atom') ||
        trimmedBody.startsWith('<?xml') ||
        trimmedBody.startsWith('<feed') ||
        trimmedBody.startsWith('<rss')
      ) {
        return parseOpdsXml(body, targetUrl, source.id, source.name, category);
      }

      // JSON array / items endpoint
      if (ct.includes('json') || trimmedBody.startsWith('{') || trimmedBody.startsWith('[')) {
        const parsed = JSON.parse(body) as unknown;
        const arr = Array.isArray(parsed)
          ? parsed
          : (parsed as Record<string, unknown>)?.results ??
            (parsed as Record<string, unknown>)?.items ??
            (parsed as Record<string, unknown>)?.data ??
            [];
        if (!Array.isArray(arr)) return [];
        return arr.slice(0, 16).map((entry: Record<string, unknown>, idx: number) => {
          const title = String(entry.title || entry.name || 'Untitled');
          const author = String(entry.author || entry.creator || source.name);
          const dl = typeof entry.downloadUrl === 'string'
            ? entry.downloadUrl
            : typeof entry.url === 'string'
              ? entry.url
              : undefined;
          const cover = typeof entry.coverUrl === 'string'
            ? entry.coverUrl
            : typeof entry.cover === 'string'
              ? entry.cover
              : undefined;
          return {
            id: `${source.id}-${entry.id ?? idx}`,
            sourceId: source.id,
            sourceName: source.name,
            title,
            author,
            category,
            kind: category === 'manga' ? 'manga' : category === 'audiobooks' ? 'audiobook' : 'book',
            format: category === 'manga' ? 'CBZ' : category === 'audiobooks' ? 'MP3' : 'EPUB',
            coverUrl: resolveUrl(cover, targetUrl),
            downloadUrl: resolveUrl(dl, targetUrl),
            synopsis: stripHtml(String(entry.description || entry.synopsis || '')),
          };
        });
      }

      // Direct HTML link extraction for custom direct sites (never fed into XML parser)
      const anchors = body.match(/<a\s[^>]*href=["'][^"']+["'][^>]*>[\s\S]*?<\/a>/gi) ?? [];
      const results: SourceSearchResult[] = [];
      const seen = new Set<string>();
      for (const a of anchors) {
        const href = getAttr(a, 'href');
        const abs = resolveUrl(href, targetUrl);
        if (!abs || seen.has(abs)) continue;
        const lower = abs.toLowerCase();
        const fmt: FileFormat | null = lower.endsWith('.epub')
          ? 'EPUB'
          : lower.endsWith('.pdf')
            ? 'PDF'
            : lower.endsWith('.cbz')
              ? 'CBZ'
              : lower.endsWith('.mp3')
                ? 'MP3'
                : lower.endsWith('.m4b')
                  ? 'M4B'
                  : null;
        if (!fmt) continue;
        seen.add(abs);
        const text = stripHtml(a) || abs.split('/').pop() || 'Untitled';
        results.push({
          id: `${source.id}-${results.length}`,
          sourceId: source.id,
          sourceName: source.name,
          title: text,
          author: source.name,
          category,
          kind: fmt === 'CBZ' ? 'manga' : fmt === 'MP3' || fmt === 'M4B' ? 'audiobook' : 'book',
          format: fmt,
          downloadUrl: abs,
        });
        if (results.length >= 16) break;
      }
      return results;
    },

    async getDownloadUrl(item): Promise<ResolvedDownload> {
      if (!item.downloadUrl) {
        throw new Error(`No download URL for "${item.title}"`);
      }
      return { url: item.downloadUrl, format: item.format };
    },

    async healthCheck(signal) {
      if (!/^https?:\/\//i.test(source.url)) {
        return { ok: false, latencyMs: 0, statusText: 'Invalid URL' };
      }
      return probeHealth([source.url], {
        signal,
        accept: isOpds
          ? 'application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8'
          : undefined,
      });
    },
  };
}
