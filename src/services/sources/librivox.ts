import {
  extractFirstTagText,
  extractSelfClosingOrOpenTags,
  extractTagContents,
  getAttr,
  stripHtml,
} from './html';
import {
  DOWNLOAD_TIMEOUT_MS,
  fetchJsonWithMirrors,
  fetchTextWithMirrors,
  probeHealth,
  SEARCH_TIMEOUT_MS,
  sourceFetch,
} from './http';
import type {
  ResolvedDownload,
  SourceAdapter,
  SourceChapter,
  SourceSearchResult,
} from './types';

const LIBRIVOX_BASE = 'https://librivox.org';
const ARCHIVE_BASE = 'https://archive.org';

interface LibriVoxBookPayload {
  id?: string | number;
  title?: string;
  language?: string;
  description?: string;
  url_zip_file?: string;
  url_rss?: string;
  url_iarchive?: string;
  totaltime?: string;
  totaltimesecs?: number;
  copyright_year?: string;
  authors?: Array<{ first_name?: string; last_name?: string }>;
}

function extractArchiveId(url?: string): string | undefined {
  if (!url) return undefined;
  return url.match(/archive\.org\/(?:details|download|metadata)\/([^/?#]+)/i)?.[1];
}

function formatDuration(secs?: number, fallback?: string): string | undefined {
  if (secs && secs > 0) {
    const hrs = Math.floor(secs / 3600);
    const mins = Math.floor((secs % 3600) / 60);
    return hrs > 0 ? `${hrs}h ${String(mins).padStart(2, '0')}m` : `${Math.max(1, mins)}m`;
  }
  if (fallback && fallback.includes(':')) {
    const [h, m] = fallback.split(':').map((n) => Number(n) || 0);
    return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${Math.max(1, m)}m`;
  }
  return undefined;
}

async function fetchLibriVoxList(url: string, signal?: AbortSignal): Promise<LibriVoxBookPayload[]> {
  const res = await sourceFetch(url, {
    signal,
    timeoutMs: SEARCH_TIMEOUT_MS,
    accept: 'application/json',
  });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { books?: LibriVoxBookPayload[] };
  return Array.isArray(data.books) ? data.books : [];
}

function mapLibriVoxPayload(b: LibriVoxBookPayload, idx: number): SourceSearchResult {
  const title = stripHtml(b.title) || 'Untitled Audiobook';
  const a0 = b.authors?.[0];
  const author =
    [a0?.first_name, a0?.last_name].filter(Boolean).join(' ').trim() || 'LibriVox Volunteer';
  const archiveId = extractArchiveId(b.url_iarchive);
  const coverUrl = archiveId
    ? `https://archive.org/services/img/${encodeURIComponent(archiveId)}`
    : undefined;
  const secs = Number(b.totaltimesecs) || 0;
  const sizeMb = secs > 0 ? Math.max(12, Math.round((secs * 16) / 1024)) : 120;

  return {
    id: `librivox-${b.id ?? idx}`,
    sourceId: 'librivox',
    sourceName: 'LibriVox',
    title,
    author,
    category: 'audiobooks',
    kind: 'audiobook',
    format: 'MP3',
    coverUrl,
    synopsis:
      stripHtml(b.description).slice(0, 300) ||
      'Public-domain audiobook narrated by LibriVox volunteers.',
    year: Number(b.copyright_year) || 0,
    sizeLabel: `${sizeMb} MB`,
    sizeMb,
    durationLabel: formatDuration(secs, b.totaltime),
    audioRssUrl: b.url_rss || (b.id ? `${LIBRIVOX_BASE}/rss/${b.id}` : undefined),
    externalId: archiveId || String(b.id ?? idx),
    pageUrl: b.url_iarchive,
  };
}

export const librivoxAdapter: SourceAdapter = {
  id: 'librivox',
  name: 'LibriVox',
  subtitle: 'Free Public-Domain Audiobooks (Chaptered MP3)',
  category: 'audiobooks',
  adapterType: 'json_api',
  defaultEnabled: true,
  baseUrl: `${LIBRIVOX_BASE}/api/feed/audiobooks`,

  async search(query, signal) {
    const trimmed = query.trim();
    let books: LibriVoxBookPayload[] = [];

    if (trimmed) {
      // LibriVox's official API `title=^` is prefix-only; try direct prefix, "The " prefix, and author prefix
      const candidates = [
        `${LIBRIVOX_BASE}/api/feed/audiobooks?title=%5E${encodeURIComponent(trimmed)}&format=json&limit=15&extended=1`,
        `${LIBRIVOX_BASE}/api/feed/audiobooks?author=%5E${encodeURIComponent(trimmed)}&format=json&limit=15&extended=1`,
      ];
      if (!/^the\s+/i.test(trimmed)) {
        candidates.push(
          `${LIBRIVOX_BASE}/api/feed/audiobooks?title=%5E${encodeURIComponent(`The ${trimmed}`)}&format=json&limit=15&extended=1`
        );
      }

      const settled = await Promise.all(
        candidates.map((u) => fetchLibriVoxList(u, signal).catch(() => []))
      );
      const seen = new Set<string>();
      for (const batch of settled) {
        for (const b of batch) {
          const key = String(b.id ?? b.title);
          if (!seen.has(key)) {
            seen.add(key);
            books.push(b);
          }
        }
      }

      // If substring query (e.g. "sherlock holmes" -> "Adventures of Sherlock Holmes") missed prefix-only API,
      // resolve matching LibriVox catalog records via LibriVox's Internet Archive mirror and hydrate RSS feeds
      if (books.length === 0 && !signal?.aborted) {
        const safeQ = trimmed.replace(/[()":]/g, ' ').trim();
        const { data } = await fetchJsonWithMirrors<{
          response?: {
            docs?: Array<{
              identifier?: string;
              title?: string;
              creator?: string | string[];
              description?: string | string[];
              year?: string | number;
            }>;
          };
        }>(
          [ARCHIVE_BASE],
          (d) =>
            `${d}/advancedsearch.php?q=${encodeURIComponent(`(${safeQ}) AND collection:librivoxaudio`)}` +
            `&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=description&fl[]=year&sort[]=downloads+desc&rows=12&output=json`,
          { signal, timeoutMs: SEARCH_TIMEOUT_MS }
        );

        const docs = data.response?.docs ?? [];
        // Try looking up the first matched exact title on LibriVox API to get its native RSS feed
        if (docs[0]?.title) {
          const exactTitle = docs[0].title.replace(/\s*\(version[^)]*\)/i, '').trim();
          const lvExact = await fetchLibriVoxList(
            `${LIBRIVOX_BASE}/api/feed/audiobooks?title=%5E${encodeURIComponent(exactTitle.slice(0, 32))}&format=json&limit=12&extended=1`,
            signal
          ).catch(() => []);
          if (lvExact.length > 0) {
            books = lvExact;
          }
        }

        if (books.length === 0 && docs.length > 0) {
          return docs
            .filter((d) => d.identifier && d.title)
            .map((doc): SourceSearchResult => ({
              id: `librivox-ia-${doc.identifier}`,
              sourceId: 'librivox',
              sourceName: 'LibriVox',
              title: stripHtml(doc.title),
              author: stripHtml(Array.isArray(doc.creator) ? doc.creator[0] : doc.creator) || 'LibriVox Volunteer',
              category: 'audiobooks',
              kind: 'audiobook',
              format: 'MP3',
              coverUrl: `${ARCHIVE_BASE}/services/img/${encodeURIComponent(doc.identifier!)}`,
              synopsis:
                stripHtml(Array.isArray(doc.description) ? doc.description[0] : doc.description).slice(0, 300) ||
                'Public-domain LibriVox audiobook.',
              year: Number(doc.year) || 0,
              sizeLabel: '95 MB',
              sizeMb: 95,
              externalId: doc.identifier!,
              pageUrl: `${ARCHIVE_BASE}/details/${encodeURIComponent(doc.identifier!)}`,
            }));
        }
      }
    } else {
      books = await fetchLibriVoxList(
        `${LIBRIVOX_BASE}/api/feed/audiobooks?format=json&limit=15&extended=1`,
        signal
      );
    }

    const english = books.filter(
      (b) => !b.language || b.language.trim().toLowerCase() === 'english'
    );

    return english.slice(0, 15).map(mapLibriVoxPayload);
  },

  async getChapters(item, signal): Promise<SourceChapter[]> {
    if (item.audioRssUrl) {
      const { text } = await fetchTextWithMirrors([LIBRIVOX_BASE], () => item.audioRssUrl!, {
        signal,
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
        accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      });

      const items = extractTagContents(text, 'item');
      const chapters: SourceChapter[] = [];

      for (let i = 0; i < items.length; i += 1) {
        const block = items[i];
        const encTags = extractSelfClosingOrOpenTags(block, 'enclosure');
        const mp3Url = encTags
          .map((t) => getAttr(t, 'url'))
          .find((u) => u && /^https?:\/\//i.test(u));
        if (!mp3Url) continue;

        const chTitle = extractFirstTagText(block, 'title') || `Chapter ${i + 1}`;
        const dur = extractFirstTagText(block, 'itunes:duration');
        chapters.push({
          id: `lv-ch-${i + 1}`,
          sourceId: 'librivox',
          title: chTitle,
          chapterNumber: String(i + 1),
          url: mp3Url,
          audioUrl: mp3Url,
          durationLabel: dur || undefined,
        });
      }

      if (chapters.length > 0) return chapters;
    }

    // Fallback to Internet Archive metadata for LibriVox archive items
    if (item.externalId) {
      const { data } = await fetchJsonWithMirrors<{
        files?: Array<{ name?: string; title?: string; length?: string; private?: boolean | string }>;
      }>(
        [ARCHIVE_BASE],
        (d) => `${d}/metadata/${encodeURIComponent(item.externalId!)}`,
        { signal, timeoutMs: DOWNLOAD_TIMEOUT_MS }
      );
      const mp3s = (data.files ?? [])
        .filter((f) => f.name && !f.private && f.name.toLowerCase().endsWith('.mp3'))
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      const preferred = mp3s.filter((f) => f.name!.toLowerCase().includes('128kb'));
      const chosen = preferred.length > 0 ? preferred : mp3s;
      return chosen.map((f, idx) => {
        const audioUrl = `${ARCHIVE_BASE}/download/${encodeURIComponent(item.externalId!)}/${encodeURIComponent(f.name!)}`;
        return {
          id: `lv-ia-${idx + 1}`,
          sourceId: 'librivox',
          title: stripHtml(f.title) || f.name!.replace(/\.mp3$/i, '').replace(/_/g, ' '),
          chapterNumber: String(idx + 1),
          url: audioUrl,
          audioUrl,
          durationLabel: f.length || undefined,
        };
      });
    }

    return [];
  },

  async getDownloadUrl(item, signal): Promise<ResolvedDownload> {
    const chapters = await this.getChapters!(item, signal);
    const first = chapters[0];
    if (!first?.audioUrl) {
      throw new Error('No MP3 audio track found in LibriVox feed');
    }
    return {
      url: first.audioUrl,
      format: 'MP3',
      filename: `${item.title.replace(/[^a-zA-Z0-9_-]+/g, '_')}.mp3`,
    };
  },

  async healthCheck(signal) {
    return probeHealth([`${LIBRIVOX_BASE}/api/feed/audiobooks?format=json&limit=1`], {
      signal,
      timeoutMs: SEARCH_TIMEOUT_MS,
      accept: 'application/json',
    });
  },
};
