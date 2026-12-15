import type { FileFormat } from '../../types/nocturne';
import { formatAuthorName, stripHtml } from './html';
import {
  DOWNLOAD_TIMEOUT_MS,
  fetchJsonWithMirrors,
  probeHealth,
  SEARCH_TIMEOUT_MS,
} from './http';
import type {
  ResolvedDownload,
  SourceAdapter,
  SourceChapter,
  SourceSearchResult,
} from './types';

const ARCHIVE_BASE = 'https://archive.org';

interface ArchiveAudioSearchResponse {
  response?: {
    docs?: Array<{
      identifier?: string;
      title?: string;
      creator?: string | string[];
      description?: string | string[];
      year?: number | string;
      downloads?: number;
      collection?: string | string[];
    }>;
  };
}

interface ArchiveMetadataFile {
  name?: string;
  title?: string;
  format?: string;
  length?: string;
  size?: string;
  track?: string;
  private?: string | boolean;
}

interface ArchiveMetadataResponse {
  files?: ArchiveMetadataFile[];
}

export const internetArchiveAudioAdapter: SourceAdapter = {
  id: 'internet-archive-audio',
  name: 'Internet Archive Audiobooks',
  subtitle: 'Spoken-Word & LibriVox Audiobooks (MP3 / M4B)',
  category: 'audiobooks',
  adapterType: 'json_api',
  defaultEnabled: true,
  baseUrl: `${ARCHIVE_BASE}/advancedsearch.php`,

  async search(query, signal) {
    const trimmed = query.trim();
    const safeQ = trimmed.replace(/[()":]/g, ' ').trim();
    // Strictly audiobooks/spoken word only — NEVER live concerts or music
    const audioScope =
      '(collection:librivoxaudio OR subject:audiobooks OR subject:"audio books") AND mediatype:audio AND NOT collection:etree AND NOT collection:audio_music';
    const qExpr = safeQ ? `(${safeQ}) AND ${audioScope}` : audioScope;

    const { data } = await fetchJsonWithMirrors<ArchiveAudioSearchResponse>(
      [ARCHIVE_BASE],
      (d) =>
        `${d}/advancedsearch.php?q=${encodeURIComponent(qExpr)}` +
        `&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=description&fl[]=year&fl[]=downloads` +
        `&sort[]=downloads+desc&rows=16&page=1&output=json`,
      { signal, timeoutMs: SEARCH_TIMEOUT_MS }
    );

    return (data.response?.docs ?? [])
      .filter((d) => Boolean(d.identifier && d.title))
      .map((doc): SourceSearchResult => {
        const id = doc.identifier!;
        const idEnc = encodeURIComponent(id);
        const rawCreator = Array.isArray(doc.creator) ? doc.creator[0] : doc.creator;
        const rawDesc = Array.isArray(doc.description) ? doc.description[0] : doc.description;

        return {
          id: `ia-audio-${id}`,
          sourceId: 'internet-archive-audio',
          sourceName: 'Internet Archive Audiobooks',
          title: stripHtml(doc.title),
          author: formatAuthorName(rawCreator || 'Internet Archive'),
          category: 'audiobooks',
          kind: 'audiobook',
          format: 'MP3',
          coverUrl: `${ARCHIVE_BASE}/services/img/${idEnc}`,
          synopsis:
            stripHtml(rawDesc).slice(0, 300) ||
            'Spoken-word audiobook hosted on Internet Archive.',
          year: Number(doc.year) || 0,
          sizeLabel: '95 MB',
          sizeMb: 95,
          externalId: id,
          pageUrl: `${ARCHIVE_BASE}/details/${idEnc}`,
        };
      });
  },

  async getChapters(item, signal): Promise<SourceChapter[]> {
    const identifier = item.externalId;
    if (!identifier) return [];

    const { data } = await fetchJsonWithMirrors<ArchiveMetadataResponse>(
      [ARCHIVE_BASE],
      (d) => `${d}/metadata/${encodeURIComponent(identifier)}`,
      { signal, timeoutMs: DOWNLOAD_TIMEOUT_MS }
    );

    const files = (data.files ?? []).filter((f) => f.name && !f.private);

    // Prefer M4B if available, otherwise standard 128kb/64kb MP3 chapter tracks
    const m4bFiles = files.filter((f) => f.name!.toLowerCase().endsWith('.m4b'));
    const allMp3 = files.filter((f) => f.name!.toLowerCase().endsWith('.mp3'));
    const mp3_128 = allMp3.filter((f) => f.name!.toLowerCase().includes('128kb'));
    const mp3_64 = allMp3.filter((f) => f.name!.toLowerCase().includes('64kb'));
    const selected =
      m4bFiles.length > 0
        ? m4bFiles
        : mp3_128.length > 0
          ? mp3_128
          : mp3_64.length > 0
            ? mp3_64
            : allMp3;

    selected.sort((a, b) => (a.name || '').localeCompare(b.name || ''));

    return selected.map((f, idx) => {
      const encodedName = f
        .name!.split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/');
      const audioUrl = `${ARCHIVE_BASE}/download/${encodeURIComponent(identifier)}/${encodedName}`;
      return {
        id: `ia-track-${idx + 1}`,
        sourceId: 'internet-archive-audio',
        title: stripHtml(f.title) || f.name!.replace(/\.[^.]+$/, '').replace(/_/g, ' '),
        chapterNumber: String(idx + 1),
        url: audioUrl,
        audioUrl,
        durationLabel: f.length || undefined,
      };
    });
  },

  async getDownloadUrl(item, signal): Promise<ResolvedDownload> {
    const chapters = await this.getChapters!(item, signal);
    const first = chapters[0];
    if (!first?.audioUrl) {
      throw new Error(`No MP3/M4B files found in Internet Archive "${item.externalId}"`);
    }
    const fmt: FileFormat = first.audioUrl.toLowerCase().endsWith('.m4b') ? 'M4B' : 'MP3';
    return {
      url: first.audioUrl,
      format: fmt,
    };
  },

  async healthCheck(signal) {
    return probeHealth(
      [
        `${ARCHIVE_BASE}/advancedsearch.php?q=collection:librivoxaudio&rows=1&output=json`,
      ],
      { signal, timeoutMs: SEARCH_TIMEOUT_MS, accept: 'application/json' }
    );
  },
};
