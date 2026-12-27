import type { Book } from '../types.ts';

const DB_NAME = 'foliovox_offline_v1';
const DB_VERSION = 1;
const AUDIO_STORE = 'chapter_audio';
const BOOKS_STORE = 'books_meta';
const PROGRESS_STORE = 'playback_progress';

export interface OfflineAudioRecord {
  key: string; // `${bookId}:${chapterIndex}`
  bookId: string;
  chapterIndex: number;
  blob: Blob;
  bytes: number;
  durationSeconds: number;
  savedAt: string;
}

export interface PlaybackProgress {
  bookId: string;
  chapterIndex: number;
  positionSeconds: number;
  updatedAt: string;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(AUDIO_STORE)) {
        const store = db.createObjectStore(AUDIO_STORE, { keyPath: 'key' });
        store.createIndex('bookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains(BOOKS_STORE)) {
        db.createObjectStore(BOOKS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(PROGRESS_STORE)) {
        db.createObjectStore(PROGRESS_STORE, { keyPath: 'bookId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function audioKey(bookId: string, chapterIndex: number): string {
  return `${bookId}:${chapterIndex}`;
}

export async function saveOfflineChapter(
  bookId: string,
  chapterIndex: number,
  blob: Blob,
  durationSeconds: number,
): Promise<OfflineAudioRecord> {
  const db = await openDB();
  const record: OfflineAudioRecord = {
    key: audioKey(bookId, chapterIndex),
    bookId,
    chapterIndex,
    blob,
    bytes: blob.size,
    durationSeconds,
    savedAt: new Date().toISOString(),
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE, 'readwrite');
    tx.objectStore(AUDIO_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return record;
}

export async function getOfflineChapter(
  bookId: string,
  chapterIndex: number,
): Promise<OfflineAudioRecord | null> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE, 'readonly');
    const req = tx.objectStore(AUDIO_STORE).get(audioKey(bookId, chapterIndex));
    req.onsuccess = () => resolve((req.result as OfflineAudioRecord) || null);
    req.onerror = () => reject(req.error);
  });
}

export async function removeOfflineChapter(bookId: string, chapterIndex: number): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE, 'readwrite');
    tx.objectStore(AUDIO_STORE).delete(audioKey(bookId, chapterIndex));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function removeOfflineBook(bookId: string): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([AUDIO_STORE, BOOKS_STORE], 'readwrite');
    const store = tx.objectStore(AUDIO_STORE);
    const idx = store.index('bookId');
    const cursorReq = idx.openCursor(IDBKeyRange.only(bookId));
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };
    tx.objectStore(BOOKS_STORE).delete(bookId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listOfflineIndex(): Promise<{
  keys: Set<string>;
  totalBytes: number;
  byBook: Record<string, { count: number; bytes: number }>;
}> {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(AUDIO_STORE, 'readonly');
      const keys = new Set<string>();
      const byBook: Record<string, { count: number; bytes: number }> = {};
      let totalBytes = 0;

      const req = tx.objectStore(AUDIO_STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const val = cursor.value as OfflineAudioRecord;
          keys.add(val.key);
          totalBytes += val.bytes || 0;
          if (!byBook[val.bookId]) byBook[val.bookId] = { count: 0, bytes: 0 };
          byBook[val.bookId].count += 1;
          byBook[val.bookId].bytes += val.bytes || 0;
          cursor.continue();
        } else {
          resolve({ keys, totalBytes, byBook });
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return { keys: new Set(), totalBytes: 0, byBook: {} };
  }
}

export async function cacheBooksMetadata(books: Book[]): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(BOOKS_STORE, 'readwrite');
      const store = tx.objectStore(BOOKS_STORE);
      store.clear();
      for (const b of books) store.put(b);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage quota errors during metadata snapshot
  }
}

export async function getCachedBooksMetadata(): Promise<Book[]> {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(BOOKS_STORE, 'readonly');
      const req = tx.objectStore(BOOKS_STORE).getAll();
      req.onsuccess = () => resolve((req.result as Book[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function savePlaybackProgress(
  bookId: string,
  chapterIndex: number,
  positionSeconds: number,
): Promise<void> {
  try {
    const db = await openDB();
    const rec: PlaybackProgress = {
      bookId,
      chapterIndex,
      positionSeconds,
      updatedAt: new Date().toISOString(),
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PROGRESS_STORE, 'readwrite');
      tx.objectStore(PROGRESS_STORE).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function getPlaybackProgress(bookId: string): Promise<PlaybackProgress | null> {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(PROGRESS_STORE, 'readonly');
      const req = tx.objectStore(PROGRESS_STORE).get(bookId);
      req.onsuccess = () => resolve((req.result as PlaybackProgress) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function clearAllOfflineAudio(): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE, 'readwrite');
    tx.objectStore(AUDIO_STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
