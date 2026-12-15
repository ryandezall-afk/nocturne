import type { FileFormat } from '../../types/nocturne';
import { formatAuthorName } from './html';
import {
  DOWNLOAD_TIMEOUT_MS,
  fetchJsonWithMirrors,
  probeHealth,
  SEARCH_TIMEOUT_MS,
} from './http';
import type { ResolvedDownload, SourceAdapter, SourceSearchResult } from './types';

const OPENLIBRARY_BASE = 'https://openlibrary.org';
const ARCHIVE_BASE = 'https://archive.org';

interface OpenLibrarySearchResponse {
  docs?: Array<{
    key?: string;
    title?: string;
    author_name?: string[];
    first_publish_year?: number;
    cover_i?: number;
    isbn?: string[];
    edition_key?: string[];
    ia?: string[];
    ebook_access?: string;
    subject?: string[];
    number_of_pages_median?: number;
  }>;
}

interface ArchiveMetadataResponse {
  files?: Array<{ name?: string; size?: string; private?: string | boolean }>;
}

export const openLibraryAdapter: SourceAdapter = {
  id: 'open-library',
  name: 'Open Library',
  subtitle: 'Millions of Books & Public Archive EPUB/PDF Editions',
  category: 'ebooks',
  adapterType: 'json_api',
  defaultEnabled: true,
  baseUrl: `${OPENLIBRARY_BASE}/search.json`,

  async search(query, signal) {
    const trimmed = query.trim();
    const fields =
      'key,title,author_name,first_publish_year,cover_i,isbn,edition_key,ia,ebook_access,subject,number_of_pages_median';
    const { data } = await fetchJsonWithMirrors<OpenLibrarySearchResponse>(
      [OPENLIBRARY_BASE],
      (d) =>
        trimmed
          ? `${d}/search.json?q=${encodeURIComponent(trimmed)}&language=eng&has_fulltext=true&limit=20&fields=${fields}`
          : `${d}/search.json?q=subject:fiction&language=eng&has_fulltext=true&sort=rating&limit=16&fields=${fields}`,
      {
        signal,
        timeoutMs: SEARCH_TIMEOUT_MS,
        headers: { 'User-Agent': 'Nocturne/1.0' },
      }
    );

    const docs = (data.docs ?? []).filter(
      (doc) => Boolean(doc.title) && Boolean(doc.ia?.length) && doc.ebook_access === 'public'
    );

    return docs.slice(0, 16).map((doc, idx): SourceSearchResult => {
      const title = doc.title || 'Untitled';
      const author = formatAuthorName(doc.author_name?.[0]);
      const iaId = doc.ia![0];
      const coverUrl = doc.cover_i
        ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg`
        : doc.isbn?.[0]
          ? `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(doc.isbn[0])}-M.jpg`
          : `https://archive.org/services/img/${encodeURIComponent(iaId)}`;

      const sizeMb = doc.number_of_pages_median
        ? Math.max(0.8, +(doc.number_of_pages_median * 0.008).toFixed(1))
        : 2.2;

      return {
        id: `ol-${(doc.key || String(idx)).replace(/[^a-zA-Z0-9_-]/g, '')}`,
        sourceId: 'open-library',
        sourceName: 'Open Library',
        title,
        author,
        category: 'ebooks',
        kind: 'book',
        format: 'EPUB',
        coverUrl,
        synopsis: doc.subject?.length
          ? `${doc.subject.slice(0, 3).join(' · ')} · Public domain edition via Open Library.`
          : 'Public domain edition indexed via Open Library & Internet Archive.',
        year: doc.first_publish_year ?? 0,
        sizeLabel: `${sizeMb} MB`,
        sizeMb,
        externalId: iaId,
        pageUrl: doc.key ? `${OPENLIBRARY_BASE}${doc.key}` : undefined,
        meta: { iaCandidates: doc.ia!.slice(0, 4).join(',') },
      };
    });
  },

  async getDownloadUrl(item, signal): Promise<ResolvedDownload> {
    const candidates = (item.meta?.iaCandidates || item.externalId || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    for (const identifier of candidates) {
      try {
        const { data } = await fetchJsonWithMirrors<ArchiveMetadataResponse>(
          [ARCHIVE_BASE],
          (d) => `${d}/metadata/${encodeURIComponent(identifier)}`,
          { signal, timeoutMs: DOWNLOAD_TIMEOUT_MS }
        );
        const files = (data.files ?? []).filter((f) => f.name && !f.private);
        const epub = files.find((f) => f.name!.toLowerCase().endsWith('.epub'));
        const pdf = files.find(
          (f) =>
            f.name!.toLowerCase().endsWith('.pdf') &&
            !f.name!.toLowerCase().includes('_encrypted') &&
            !f.name!.toLowerCase().includes('_lcp')
        );
        const chosen = epub || pdf;
        if (chosen?.name) {
          const fmt: FileFormat = chosen.name.toLowerCase().endsWith('.epub') ? 'EPUB' : 'PDF';
          const enc = chosen.name
            .split('/')
            .map((s) => encodeURIComponent(s))
            .join('/');
          return {
            url: `${ARCHIVE_BASE}/download/${encodeURIComponent(identifier)}/${enc}`,
            format: fmt,
            filename: chosen.name,
          };
        }
      } catch {
        // try next IA edition
      }
    }

    throw new Error(`No downloadable EPUB/PDF found for Open Library item "${item.title}"`);
  },

  async healthCheck(signal) {
    return probeHealth([`${OPENLIBRARY_BASE}/search.json?q=dune&limit=1`], {
      signal,
      timeoutMs: SEARCH_TIMEOUT_MS,
      headers: { 'User-Agent': 'Nocturne/1.0' },
      accept: 'application/json',
    });
  },
};
