import { invoke } from '@tauri-apps/api/core';
import { isNativeTauriApp } from '../lib/platform';
import type { FileFormat, LibraryBook } from '../types/nocturne';
import { getVaultBlob, saveVaultBook } from './localVault';
import { toggleBookToOffline } from './librarySync';

export interface ScannedDeviceFile {
  path: string;
  filename: string;
  format: FileFormat;
  size_bytes: number;
}

function normalizeTitleFromFilename(filename: string): string {
  return filename
    .replace(/\.[^/.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeMirrorFilename(title: string, format: FileFormat): string {
  const safeBase = title
    .replace(/[^a-zA-Z0-9 ._-]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 96);
  const ext = format.toLowerCase();
  return `${safeBase || 'nocturne-item'}.${ext}`;
}

/**
 * Mirrors a downloaded file blob into the persistent `Documents/Nocturne` folder
 * when running inside Tauri native (Android/Desktop) so downloads survive reinstalls.
 */
export async function mirrorBlobToDeviceFolder(
  title: string,
  format: FileFormat,
  blob: Blob
): Promise<string | null> {
  if (!isNativeTauriApp()) return null;
  try {
    const filename = sanitizeMirrorFilename(title, format);
    const buffer = await blob.arrayBuffer();
    const bytes = Array.from(new Uint8Array(buffer));
    const savedPath = await invoke<string>('mirror_file_to_documents', {
      filename,
      bytes,
    });
    return savedPath;
  } catch {
    return null;
  }
}

/**
 * Scans `Documents/Nocturne` for `.epub`, `.cbz`, `.cbr`, `.pdf`, `.m4b`, `.mp3` files.
 */
export async function scanNocturneDeviceFolder(): Promise<ScannedDeviceFile[]> {
  if (!isNativeTauriApp()) return [];
  try {
    const files = await invoke<ScannedDeviceFile[]>('scan_documents_folder');
    return Array.isArray(files) ? files : [];
  } catch {
    return [];
  }
}

/**
 * Reads a file from `Documents/Nocturne` as a Blob.
 */
export async function readDeviceFileAsBlob(
  path: string,
  format: FileFormat
): Promise<Blob | null> {
  if (!isNativeTauriApp()) return null;
  try {
    const bytes = await invoke<number[]>('read_device_file', { path });
    const mimeMap: Record<FileFormat, string> = {
      EPUB: 'application/epub+zip',
      PDF: 'application/pdf',
      CBZ: 'application/vnd.comicbook+zip',
      CBR: 'application/vnd.comicbook-rar',
      M4B: 'audio/mp4',
      MP3: 'audio/mpeg',
    };
    return new Blob([new Uint8Array(bytes)], {
      type: mimeMap[format] || 'application/octet-stream',
    });
  } catch {
    return null;
  }
}

/**
 * Scans `Documents/Nocturne` and relinks matching Library entries (or imports newly found files)
 * as `📱 Offline` (`storageMode: 'offline'`, `cachedLocally: true`).
 */
export async function relinkDeviceFolderFiles(
  currentLibrary: LibraryBook[]
): Promise<{ updatedLibrary: LibraryBook[]; relinkedCount: number; importedCount: number }> {
  const scanned = await scanNocturneDeviceFolder();
  if (scanned.length === 0) {
    return { updatedLibrary: currentLibrary, relinkedCount: 0, importedCount: 0 };
  }

  const nextLib = [...currentLibrary];
  let relinkedCount = 0;
  let importedCount = 0;

  for (const file of scanned) {
    const cleanTitle = normalizeTitleFromFilename(file.filename);
    const lowerTitle = cleanTitle.toLowerCase();
    const sizeMb = Math.max(0.1, +(file.size_bytes / (1024 * 1024)).toFixed(2));

    const matchIdx = nextLib.findIndex(
      (b) =>
        b.localFilePath === file.path ||
        (b.title.trim().toLowerCase() === lowerTitle && b.format === file.format)
    );

    if (matchIdx >= 0) {
      const existing = nextLib[matchIdx];
      if (!existing.cachedLocally || existing.storageMode !== 'offline') {
        const blob = await readDeviceFileAsBlob(file.path, file.format);
        if (blob) {
          const updated = toggleBookToOffline(existing, {
            localFilePath: file.path,
            sizeMb,
            sizeLabel: `${sizeMb >= 10 ? Math.round(sizeMb) : sizeMb.toFixed(1)} MB`,
          });
          await saveVaultBook(updated, blob).catch(() => {});
          nextLib[matchIdx] = updated;
          relinkedCount += 1;
        }
      }
    } else {
      const blob = await readDeviceFileAsBlob(file.path, file.format);
      if (blob) {
        const isAudio = file.format === 'M4B' || file.format === 'MP3';
        const isManga = file.format === 'CBZ' || file.format === 'CBR';
        const imported: LibraryBook = {
          id: `device-${file.format.toLowerCase()}-${lowerTitle.replace(/[^a-z0-9]+/g, '-').slice(0, 48)}`,
          title: cleanTitle || file.filename,
          author: 'Device Folder',
          kind: isAudio ? 'audiobook' : isManga ? 'manga' : 'book',
          format: file.format,
          sizeLabel: `${sizeMb >= 10 ? Math.round(sizeMb) : sizeMb.toFixed(1)} MB`,
          sizeMb,
          currentSeconds: isAudio ? 0 : undefined,
          currentChapter: 1,
          progress: 0,
          statusLabel: 'NEW',
          coverTheme: 'dune',
          location: 'local',
          storageMode: 'offline',
          cachedLocally: true,
          localFilePath: file.path,
          synopsis: `Detected in Documents/Nocturne (${file.filename}).`,
          year: new Date().getFullYear(),
          lastOpenedAt: Date.now(),
          addedAt: Date.now(),
          updatedAt: Date.now(),
          serviceSource: 'local',
        };
        await saveVaultBook(imported, blob).catch(() => {});
        nextLib.unshift(imported);
        importedCount += 1;
      }
    }
  }

  return { updatedLibrary: nextLib, relinkedCount, importedCount };
}

/**
 * Loads a book's local binary Blob from IndexedDB, falling back to `Documents/Nocturne`
 * on Tauri native if `localFilePath` is set and IndexedDB was evicted.
 */
export async function getBookBlobWithDeviceFallback(
  book: Pick<LibraryBook, 'id' | 'localFilePath' | 'format'>
): Promise<Blob | null> {
  const vaultBlob = await getVaultBlob(book.id);
  if (vaultBlob) return vaultBlob;
  if (book.localFilePath) {
    return await readDeviceFileAsBlob(book.localFilePath, book.format);
  }
  return null;
}
