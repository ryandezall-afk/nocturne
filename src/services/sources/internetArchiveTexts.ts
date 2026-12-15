import type { FileFormat } from '../../types/nocturne';
import { formatAuthorName, stripHtml } from './html';
import {
  DOWNLOAD_TIMEOUT_MS,
  fetchJsonWithMirrors,
  probeHealth,
  SEARCH_TIMEOUT_MS,
} from './http';
import type { ResolvedDownload, SourceAdapter, SourceSearchResult } from './types';

const ARCHIVE_BASE = 'https://archive.org';

interface ArchiveSearchResponse {
  response?: {
    docs?: Array<{
      identifier?: string;
      title?: string;
      creator?: string | string[];
      description?: string | string[];
      year?: number | string;
      downloads?: number;
      format?: string[];
    }>;
  };
}

interface ArchiveMetadataResponse {
  files?: Array<{
    name?: string;
    format?: string;
    size?: string;
    private?: string | boolean;
  }>;
}

export const internetArchiveTextsAdapter: SourceAdapter = {
  id: 'internet-archive-texts',
  name: 'Internet Archive Books',
  subtitle: 'Free Downloadable EPUB & PDF Books',
  category: 'ebooks',
  adapterType: 'json_api',
  defaultEnabled: true,
  baseUrl: `${ARCHIVE_BASE}/advancedsearch.php`,

  async search(query, signal) {
    const trimmed = query.trim();
    const safeQ = trimmed.replace(/[()":]/g, ' ').trim();
    // Strictly filter to mediatype:texts with downloadable EPUB/PDF and exclude borrow-only/lending items
    const qExpr = safeQ
      ? `(${safeQ}) AND mediatype:texts AND (format:"EPUB" OR format:"Text PDF") AND NOT collection:inlibrary AND NOT collection:printdisabled`
      : `mediatype:texts AND format:"EPUB" AND NOT collection:inlibrary AND NOT collection:printdisabled`;

    const { data } = await fetchJsonWithMirrors<ArchiveSearchResponse>(
      [ARCHIVE_BASE],
      (d) =>
        `${d}/advancedsearch.php?q=${encodeURIComponent(qExpr)}` +
        `&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=description&fl[]=year&fl[]=downloads&fl[]=format` +
        `&sort[]=downloads+desc&rows=16&page=1&output=json`,
      { signal, timeoutMs: SEARCH_TIMEOUT_MS }
    );

    const docs = data.response?.docs ?? [];
    const results: SourceSearchResult[] = [];

    for (const doc of docs) {
      if (!doc.identifier || !doc.title) continue;
      const formats = (doc.format ?? []).map((f) => f.toLowerCase());
      const hasEpub = formats.some((f) => f.includes('epub'));
      const hasPdf = formats.some((f) => f.includes('pdf'));
      if (!hasEpub && !hasPdf) continue;

      const format: FileFormat = hasEpub ? 'EPUB' : 'PDF';
      const rawCreator = Array.isArray(doc.creator) ? doc.creator[0] : doc.creator;
      const rawDesc = Array.isArray(doc.description) ? doc.description[0] : doc.description;
      const idEnc = encodeURIComponent(doc.identifier);

      results.push({
        id: `ia-text-${doc.identifier}`,
        sourceId: 'internet-archive-texts',
        sourceName: 'Internet Archive Books',
        title: stripHtml(doc.title),
        author: formatAuthorName(rawCreator),
        category: 'ebooks',
        kind: 'book',
        format,
        coverUrl: `${ARCHIVE_BASE}/services/img/${idEnc}`,
        synopsis:
          stripHtml(rawDesc).slice(0, 280) ||
          'Publicly downloadable book hosted on Internet Archive.',
        year: Number(doc.year) || 0,
        sizeLabel: format === 'EPUB' ? '2.2 MB' : '6.0 MB',
        sizeMb: format === 'EPUB' ? 2.2 : 6.0,
        externalId: doc.identifier,
        pageUrl: `${ARCHIVE_BASE}/details/${idEnc}`,
      });
    }

    return results;
  },

  async getDownloadUrl(item, signal): Promise<ResolvedDownload> {
    const identifier = item.externalId;
    if (!identifier) throw new Error('Missing Internet Archive identifier');

    const { data } = await fetchJsonWithMirrors<ArchiveMetadataResponse>(
      [ARCHIVE_BASE],
      (d) => `${d}/metadata/${encodeURIComponent(identifier)}`,
      { signal, timeoutMs: DOWNLOAD_TIMEOUT_MS }
    );

    const files = (data.files ?? []).filter((f) => f.name && !f.private);
    const epubFile = files.find((f) => f.name!.toLowerCase().endsWith('.epub'));
    const pdfFile = files.find(
      (f) =>
        f.name!.toLowerCase().endsWith('.pdf') &&
        !f.name!.toLowerCase().includes('_encrypted') &&
        !f.name!.toLowerCase().includes('_lcp')
    );

    const chosen = item.format === 'PDF' ? pdfFile || epubFile : epubFile || pdfFile;
    if (!chosen?.name) {
      throw new Error(`No publicly downloadable EPUB/PDF found in archive "${identifier}"`);
    }

    const fmt: FileFormat = chosen.name.toLowerCase().endsWith('.epub') ? 'EPUB' : 'PDF';
    const encodedName = chosen.name
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const sizeBytes = Number(chosen.size || 0);

    return {
      url: `${ARCHIVE_BASE}/download/${encodeURIComponent(identifier)}/${encodedName}`,
      format: fmt,
      filename: chosen.name,
      sizeMb: sizeBytes > 0 ? +(sizeBytes / (1024 * 1024)).toFixed(2) : undefined,
    };
  },

  async healthCheck(signal) {
    return probeHealth(
      [`${ARCHIVE_BASE}/advancedsearch.php?q=mediatype:texts&rows=1&output=json`],
      { signal, timeoutMs: SEARCH_TIMEOUT_MS, accept: 'application/json' }
    );
  },
};
