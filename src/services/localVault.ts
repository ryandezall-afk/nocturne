import type { FileFormat, LibraryBook } from '../types/nocturne';
import {
  extractAudioCoverDataUrl,
  inspectCbzBlob,
  parseEpubBlob,
} from './archiveParser';

const DB_NAME = 'nocturne_vault_v1';
const DB_VERSION = 1;
const STORE_BOOKS = 'books';
const STORE_BLOBS = 'blobs';
const STORE_COVERS = 'covers';

export interface VaultBlobRecord {
  id: string;
  blob: Blob;
  mimeType: string;
  sizeBytes: number;
  format: FileFormat;
  kind: 'book' | 'audiobook' | 'manga';
  updatedAt: number;
}

export interface VaultCoverRecord {
  id: string;
  dataUrl: string;
  sizeBytes: number;
  updatedAt: number;
}

export interface VaultStorageBreakdown {
  totalBytes: number;
  epubBytes: number;
  mangaBytes: number;
  audioBytes: number;
  coverBytes: number;
  itemCount: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openVaultDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BOOKS)) {
        db.createObjectStore(STORE_BOOKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_COVERS)) {
        db.createObjectStore(STORE_COVERS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Failed to open IndexedDB vault.'));
    };
  });
  return dbPromise;
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
  });
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed.'));
  });
}

export async function saveVaultBook(
  book: LibraryBook,
  blob?: Blob,
  coverDataUrl?: string
): Promise<void> {
  const db = await openVaultDb();
  const stores = [STORE_BOOKS];
  if (blob) stores.push(STORE_BLOBS);
  if (coverDataUrl) stores.push(STORE_COVERS);

  const tx = db.transaction(stores, 'readwrite');
  const cleanBook: LibraryBook = {
    ...book,
    cachedLocally: Boolean(blob) || book.cachedLocally,
  };
  tx.objectStore(STORE_BOOKS).put(cleanBook);

  if (blob) {
    const record: VaultBlobRecord = {
      id: book.id,
      blob,
      mimeType: blob.type || 'application/octet-stream',
      sizeBytes: blob.size,
      format: book.format,
      kind: book.kind,
      updatedAt: Date.now(),
    };
    tx.objectStore(STORE_BLOBS).put(record);
  }

  if (coverDataUrl) {
    const coverRecord: VaultCoverRecord = {
      id: book.id,
      dataUrl: coverDataUrl,
      sizeBytes: coverDataUrl.length,
      updatedAt: Date.now(),
    };
    tx.objectStore(STORE_COVERS).put(coverRecord);
  }

  await txDone(tx);
}

export async function getVaultBook(id: string): Promise<LibraryBook | null> {
  try {
    const db = await openVaultDb();
    const tx = db.transaction(STORE_BOOKS, 'readonly');
    const result = await reqPromise<LibraryBook | undefined>(tx.objectStore(STORE_BOOKS).get(id));
    return result ?? null;
  } catch {
    return null;
  }
}

export async function listVaultBooks(): Promise<LibraryBook[]> {
  try {
    const db = await openVaultDb();
    const tx = db.transaction([STORE_BOOKS, STORE_COVERS, STORE_BLOBS], 'readonly');
    const [books, covers, blobs] = await Promise.all([
      reqPromise<LibraryBook[]>(tx.objectStore(STORE_BOOKS).getAll()),
      reqPromise<VaultCoverRecord[]>(tx.objectStore(STORE_COVERS).getAll()),
      reqPromise<VaultBlobRecord[]>(tx.objectStore(STORE_BLOBS).getAll()),
    ]);
    const coverMap = new Map(covers.map((c) => [c.id, c.dataUrl]));
    const blobSet = new Set(blobs.map((b) => b.id));
    return (books || []).map((b) => ({
      ...b,
      cachedLocally: blobSet.has(b.id) || b.cachedLocally,
      coverImageUrl: b.coverImageUrl || coverMap.get(b.id),
    }));
  } catch {
    return [];
  }
}

export async function getVaultBlob(id: string): Promise<Blob | null> {
  try {
    const db = await openVaultDb();
    const tx = db.transaction(STORE_BLOBS, 'readonly');
    const rec = await reqPromise<VaultBlobRecord | undefined>(tx.objectStore(STORE_BLOBS).get(id));
    return rec?.blob ?? null;
  } catch {
    return null;
  }
}

export function audioChapterBlobKey(bookId: string, chapterIndex: number): string {
  return `${bookId}::ch::${chapterIndex}`;
}

export function chapterBlobKey(bookId: string, chapterId: string): string {
  return `${bookId}::chap::${chapterId}`;
}

export async function saveChapterBlob(
  bookId: string,
  chapterId: string,
  blob: Blob,
  format: FileFormat,
  kind: 'book' | 'audiobook' | 'manga'
): Promise<void> {
  const db = await openVaultDb();
  const tx = db.transaction(STORE_BLOBS, 'readwrite');
  tx.objectStore(STORE_BLOBS).put({
    id: chapterBlobKey(bookId, chapterId),
    blob,
    mimeType: blob.type || 'application/octet-stream',
    sizeBytes: blob.size,
    format,
    kind,
    updatedAt: Date.now(),
  } satisfies VaultBlobRecord);
  await txDone(tx);
}

export async function getChapterBlob(
  bookId: string,
  chapterId: string
): Promise<Blob | null> {
  return getVaultBlob(chapterBlobKey(bookId, chapterId));
}

export async function deleteChapterBlob(bookId: string, chapterId: string): Promise<void> {
  try {
    const db = await openVaultDb();
    const tx = db.transaction(STORE_BLOBS, 'readwrite');
    tx.objectStore(STORE_BLOBS).delete(chapterBlobKey(bookId, chapterId));
    await txDone(tx);
  } catch {
    // ignore
  }
}

export async function deleteChapterBlobs(bookId: string, chapterIds: string[]): Promise<void> {
  if (chapterIds.length === 0) return;
  try {
    const db = await openVaultDb();
    const tx = db.transaction(STORE_BLOBS, 'readwrite');
    const store = tx.objectStore(STORE_BLOBS);
    for (const cid of chapterIds) {
      store.delete(chapterBlobKey(bookId, cid));
    }
    await txDone(tx);
  } catch {
    // ignore
  }
}

export async function listDownloadedChapterIds(bookId: string): Promise<string[]> {
  try {
    const db = await openVaultDb();
    const prefix = `${bookId}::chap::`;
    const tx = db.transaction(STORE_BLOBS, 'readonly');
    const keys = await reqPromise<IDBValidKey[]>(tx.objectStore(STORE_BLOBS).getAllKeys());
    return (keys || [])
      .map((k) => String(k))
      .filter((k) => k.startsWith(prefix))
      .map((k) => k.slice(prefix.length));
  } catch {
    return [];
  }
}

export async function saveAudioChapterBlobs(
  bookId: string,
  tracks: Array<{ chapterIndex: number; blob: Blob; format: FileFormat }>
): Promise<void> {
  if (tracks.length === 0) return;
  const db = await openVaultDb();
  const tx = db.transaction(STORE_BLOBS, 'readwrite');
  const store = tx.objectStore(STORE_BLOBS);
  const now = Date.now();
  for (const t of tracks) {
    store.put({
      id: audioChapterBlobKey(bookId, t.chapterIndex),
      blob: t.blob,
      mimeType: t.blob.type || 'audio/mpeg',
      sizeBytes: t.blob.size,
      format: t.format,
      kind: 'audiobook',
      updatedAt: now,
    } satisfies VaultBlobRecord);
  }
  await txDone(tx);
}

export async function getAudioChapterBlob(
  bookId: string,
  chapterIndex: number
): Promise<Blob | null> {
  const chBlob = await getVaultBlob(audioChapterBlobKey(bookId, chapterIndex));
  if (chBlob) return chBlob;
  if (chapterIndex === 0) {
    return getVaultBlob(bookId);
  }
  return null;
}

async function listChapterBlobKeysForBook(db: IDBDatabase, bookId: string): Promise<string[]> {
  const audioPrefix = `${bookId}::ch::`;
  const chapPrefix = `${bookId}::chap::`;
  const readTx = db.transaction(STORE_BLOBS, 'readonly');
  const keys = await reqPromise<IDBValidKey[]>(readTx.objectStore(STORE_BLOBS).getAllKeys());
  return (keys || [])
    .map((k) => String(k))
    .filter((k) => k.startsWith(audioPrefix) || k.startsWith(chapPrefix));
}

export async function getVaultCoverUrl(id: string): Promise<string | null> {
  try {
    const db = await openVaultDb();
    const tx = db.transaction(STORE_COVERS, 'readonly');
    const rec = await reqPromise<VaultCoverRecord | undefined>(tx.objectStore(STORE_COVERS).get(id));
    return rec?.dataUrl ?? null;
  } catch {
    return null;
  }
}

export async function deleteVaultBook(id: string): Promise<void> {
  try {
    const db = await openVaultDb();
    const chapterKeys = await listChapterBlobKeysForBook(db, id);
    const tx = db.transaction([STORE_BOOKS, STORE_BLOBS, STORE_COVERS], 'readwrite');
    tx.objectStore(STORE_BOOKS).delete(id);
    tx.objectStore(STORE_BLOBS).delete(id);
    for (const ck of chapterKeys) {
      tx.objectStore(STORE_BLOBS).delete(ck);
    }
    tx.objectStore(STORE_COVERS).delete(id);
    await txDone(tx);
  } catch {
    // ignore
  }
}

/**
 * Deletes only the heavy binary file blob for a book while preserving its
 * lightweight Library entry & progress (flips the book from Offline back to Online).
 */
export async function deleteVaultBlobOnly(id: string): Promise<void> {
  try {
    const db = await openVaultDb();
    const chapterKeys = await listChapterBlobKeysForBook(db, id);
    const readTx = db.transaction(STORE_BOOKS, 'readonly');
    const existing = await reqPromise<LibraryBook | undefined>(readTx.objectStore(STORE_BOOKS).get(id));

    const tx = db.transaction([STORE_BLOBS, STORE_BOOKS], 'readwrite');
    tx.objectStore(STORE_BLOBS).delete(id);
    for (const ck of chapterKeys) {
      tx.objectStore(STORE_BLOBS).delete(ck);
    }
    if (existing) {
      tx.objectStore(STORE_BOOKS).put({
        ...existing,
        cachedLocally: false,
        storageMode: 'stream',
        location:
          existing.location === 'both'
            ? 'server'
            : existing.location === 'local'
            ? 'stream'
            : existing.location,
        chapters: undefined,
        downloadedChapterIds: [],
        seriesChapters: existing.seriesChapters?.map((c) => ({
          ...c,
          offlineDownloaded: false,
          offlineSizeBytes: undefined,
        })),
      });
    }
    await txDone(tx);
  } catch {
    // ignore
  }
}

export async function getVaultStorageBreakdown(): Promise<VaultStorageBreakdown> {
  try {
    const db = await openVaultDb();
    const tx = db.transaction([STORE_BLOBS, STORE_COVERS], 'readonly');
    const [blobs, covers] = await Promise.all([
      reqPromise<VaultBlobRecord[]>(tx.objectStore(STORE_BLOBS).getAll()),
      reqPromise<VaultCoverRecord[]>(tx.objectStore(STORE_COVERS).getAll()),
    ]);

    let epubBytes = 0;
    let mangaBytes = 0;
    let audioBytes = 0;
    for (const b of blobs || []) {
      const bytes = Number(b.sizeBytes || b.blob?.size || 0);
      if (b.kind === 'manga' || b.format === 'CBZ' || b.format === 'CBR') {
        mangaBytes += bytes;
      } else if (b.kind === 'audiobook' || b.format === 'M4B' || b.format === 'MP3') {
        audioBytes += bytes;
      } else {
        epubBytes += bytes;
      }
    }

    let coverBytes = 0;
    for (const c of covers || []) {
      coverBytes += Number(c.sizeBytes || c.dataUrl?.length || 0);
    }

    return {
      totalBytes: epubBytes + mangaBytes + audioBytes + coverBytes,
      epubBytes,
      mangaBytes,
      audioBytes,
      coverBytes,
      itemCount: (blobs || []).length,
    };
  } catch {
    return {
      totalBytes: 0,
      epubBytes: 0,
      mangaBytes: 0,
      audioBytes: 0,
      coverBytes: 0,
      itemCount: 0,
    };
  }
}

export async function clearVaultCategory(
  category: 'epub' | 'manga' | 'audiobooks' | 'cache'
): Promise<void> {
  try {
    const db = await openVaultDb();
    if (category === 'cache') {
      const tx = db.transaction(STORE_COVERS, 'readwrite');
      tx.objectStore(STORE_COVERS).clear();
      await txDone(tx);
      return;
    }

    const txRead = db.transaction(STORE_BLOBS, 'readonly');
    const blobs = await reqPromise<VaultBlobRecord[]>(txRead.objectStore(STORE_BLOBS).getAll());
    const idsToDelete: string[] = [];
    for (const b of blobs || []) {
      const isManga = b.kind === 'manga' || b.format === 'CBZ' || b.format === 'CBR';
      const isAudio = b.kind === 'audiobook' || b.format === 'M4B' || b.format === 'MP3';
      const isEpub = !isManga && !isAudio;
      if (
        (category === 'manga' && isManga) ||
        (category === 'audiobooks' && isAudio) ||
        (category === 'epub' && isEpub)
      ) {
        idsToDelete.push(b.id);
      }
    }
    if (idsToDelete.length === 0) return;

    const txWrite = db.transaction([STORE_BLOBS, STORE_BOOKS, STORE_COVERS], 'readwrite');
    for (const id of idsToDelete) {
      txWrite.objectStore(STORE_BLOBS).delete(id);
      txWrite.objectStore(STORE_BOOKS).delete(id);
      txWrite.objectStore(STORE_COVERS).delete(id);
    }
    await txDone(txWrite);
  } catch {
    // ignore
  }
}

export async function clearAllVaultData(): Promise<void> {
  try {
    const db = await openVaultDb();
    const tx = db.transaction([STORE_BOOKS, STORE_BLOBS, STORE_COVERS], 'readwrite');
    tx.objectStore(STORE_BOOKS).clear();
    tx.objectStore(STORE_BLOBS).clear();
    tx.objectStore(STORE_COVERS).clear();
    await txDone(tx);
  } catch {
    // ignore
  }
}

/**
 * Re-extract missing native covers (and EPUB metadata) for any already-stored local files in IndexedDB.
 */
export async function backfillVaultCovers(): Promise<number> {
  let updatedCount = 0;
  try {
    const db = await openVaultDb();
    const tx = db.transaction([STORE_BOOKS, STORE_BLOBS, STORE_COVERS], 'readonly');
    const [books, blobs, covers] = await Promise.all([
      reqPromise<LibraryBook[]>(tx.objectStore(STORE_BOOKS).getAll()),
      reqPromise<VaultBlobRecord[]>(tx.objectStore(STORE_BLOBS).getAll()),
      reqPromise<VaultCoverRecord[]>(tx.objectStore(STORE_COVERS).getAll()),
    ]);

    const coverSet = new Set((covers || []).map((c) => c.id));
    const bookMap = new Map((books || []).map((b) => [b.id, b]));

    for (const blobRec of blobs || []) {
      const book = bookMap.get(blobRec.id);
      const hasCover = coverSet.has(blobRec.id) || Boolean(book?.coverImageUrl);
      if (hasCover) continue;

      let coverDataUrl: string | undefined;
      let parsedTitle: string | undefined;
      let parsedAuthor: string | undefined;

      if (blobRec.format === 'EPUB') {
        const parsed = await parseEpubBlob(blobRec.blob, book?.title, { metadataOnly: true }).catch(
          () => null
        );
        if (parsed) {
          coverDataUrl = parsed.coverDataUrl;
          if (parsed.title && parsed.title !== 'Untitled EPUB') parsedTitle = parsed.title;
          if (parsed.author && parsed.author !== 'Unknown Author') parsedAuthor = parsed.author;
        }
      } else if (blobRec.format === 'CBZ') {
        const inspected = await inspectCbzBlob(blobRec.blob).catch(() => null);
        if (inspected?.coverDataUrl) {
          coverDataUrl = inspected.coverDataUrl;
        }
      } else if (blobRec.format === 'MP3' || blobRec.format === 'M4B') {
        coverDataUrl = await extractAudioCoverDataUrl(blobRec.blob).catch(() => undefined);
      }

      if (coverDataUrl || parsedTitle || parsedAuthor) {
        const writeStores = [STORE_COVERS, ...(book ? [STORE_BOOKS] : [])];
        const wtx = db.transaction(writeStores, 'readwrite');
        if (coverDataUrl) {
          wtx.objectStore(STORE_COVERS).put({
            id: blobRec.id,
            dataUrl: coverDataUrl,
            sizeBytes: coverDataUrl.length,
            updatedAt: Date.now(),
          });
        }
        if (book) {
          wtx.objectStore(STORE_BOOKS).put({
            ...book,
            title: parsedTitle || book.title,
            author: parsedAuthor || book.author,
            coverImageUrl: coverDataUrl || book.coverImageUrl,
          });
        }
        await txDone(wtx);
        updatedCount += 1;
      }
    }
  } catch {
    // ignore
  }
  return updatedCount;
}
