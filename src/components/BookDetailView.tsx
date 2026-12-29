import React, { useState } from 'react';
import {
  ArrowLeft,
  Play,
  Radio,
  Download,
  DownloadCloud,
  BookmarkCheck,
  Trash2,
  ListPlus,
  Loader2,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Pause,
  BookUp,
} from 'lucide-react';
import type { Book, Chapter, NarrationStyleId, StylePreset, VoiceId, VoiceOption } from '../types.ts';
import { BookCover } from './BookCover.tsx';
import { formatBytes, formatDuration, formatNumber, formatReadableDuration } from '../lib/format.ts';
import { audioKey } from '../lib/offlineStore.ts';
import { downloadWithAuth } from '../lib/api.ts';

interface BookDetailViewProps {
  book: Book;
  voices: VoiceOption[];
  styles: StylePreset[];
  activeBookId: string | null;
  activeChapterIndex: number | null;
  isPlaying: boolean;
  isStreamingLive: boolean;
  offlineKeys: Set<string>;
  savingOfflineKey: string | null;
  isOnline: boolean;
  audiobookshelfConfigured?: boolean;
  onBack: () => void;
  onUpdateBookSettings: (patch: Partial<Pick<Book, 'voice' | 'style' | 'speed' | 'pitch'>>) => void;
  onConvertBook: (onlyPending: boolean) => void;
  onConvertChapter: (chapterIndex: number) => void;
  onPlayChapter: (book: Book, chapter: Chapter) => void;
  onStreamChapter: (book: Book, chapter: Chapter) => void;
  onToggleOfflineChapter: (book: Book, chapter: Chapter) => void;
  onSaveBookOffline: (book: Book) => void;
  onSendToAudiobookshelf?: (book: Book) => Promise<void>;
  onDeleteBook: (book: Book) => void;
}

const STATUS_LABEL: Record<Chapter['status'], string> = {
  ready: 'Ready',
  generating: 'Generating',
  queued: 'Queued',
  pending: 'Not converted',
  error: 'Failed',
};

export const BookDetailView: React.FC<BookDetailViewProps> = ({
  book,
  voices,
  styles,
  activeBookId,
  activeChapterIndex,
  isPlaying,
  isStreamingLive,
  offlineKeys,
  savingOfflineKey,
  isOnline,
  audiobookshelfConfigured,
  onBack,
  onUpdateBookSettings,
  onConvertBook,
  onConvertChapter,
  onPlayChapter,
  onStreamChapter,
  onToggleOfflineChapter,
  onSaveBookOffline,
  onSendToAudiobookshelf,
  onDeleteBook,
}) => {
  const [expandedChapter, setExpandedChapter] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const readyCount = book.chapters.filter((c) => c.status === 'ready').length;
  const offlineCount = book.chapters.filter((c) => offlineKeys.has(audioKey(book.id, c.index))).length;
  const totalAudioSeconds = book.chapters.reduce(
    (sum, c) => sum + (c.durationSeconds || c.estimatedSeconds),
    0,
  );
  const hasPending = readyCount < book.chapters.length;

  return (
    <div className="space-y-8">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to library
      </button>

      {/* Book Header */}
      <div className="flex flex-col md:flex-row gap-8 items-start">
        <BookCover
          book={book}
          className="w-40 sm:w-48 aspect-[3/4] rounded-xl border border-slate-200 dark:border-slate-800 shrink-0 shadow-sm"
        />

        <div className="flex-1 min-w-0 space-y-5">
          <div>
            <h1 className="font-serif text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
              {book.title}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600 dark:text-slate-400">
              <span>{book.author}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{book.chapters.length} chapters</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{formatNumber(book.totalWords)} words</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{formatReadableDuration(totalAudioSeconds)}</span>
              {readyCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums text-[#0F766E] dark:text-teal-400 font-medium">
                    {readyCount}/{book.chapters.length} ready
                  </span>
                </>
              )}
              {offlineCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{offlineCount} saved offline</span>
                </>
              )}
              {book.audiobookshelfStatus === 'uploading' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-600 dark:text-amber-400 font-medium">
                    Uploading to Audiobookshelf…
                  </span>
                </>
              )}
              {book.audiobookshelfStatus === 'synced' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#0F766E] dark:text-teal-400 font-medium">
                    In Audiobookshelf
                  </span>
                </>
              )}
            </div>
            {book.audiobookshelfStatus === 'error' && book.audiobookshelfError && (
              <p className="mt-2 text-xs text-red-600 dark:text-red-400">
                Audiobookshelf upload failed: {book.audiobookshelfError}
              </p>
            )}
            {book.description && (
              <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                {book.description}
              </p>
            )}
          </div>

          {/* Primary actions */}
          <div className="flex flex-wrap items-center gap-2.5">
            {book.chapters.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const firstReady = book.chapters.find((c) => c.status === 'ready');
                  if (firstReady) onPlayChapter(book, firstReady);
                  else onStreamChapter(book, book.chapters[0]);
                }}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D655E] transition-colors cursor-pointer whitespace-nowrap"
              >
                {readyCount > 0 ? <Play className="w-4 h-4 fill-current" /> : <Radio className="w-4 h-4" />}
                {readyCount > 0 ? 'Play audiobook' : 'Stream Chapter 1'}
              </button>
            )}

            <button
              type="button"
              onClick={() => onConvertBook(hasPending)}
              disabled={!isOnline}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <ListPlus className="w-4 h-4" />
              {hasPending ? 'Convert remaining' : 'Re-convert all'}
            </button>

            {readyCount > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => onSaveBookOffline(book)}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {offlineCount === readyCount ? (
                    <BookmarkCheck className="w-4 h-4 text-[#0F766E] dark:text-teal-400" />
                  ) : (
                    <DownloadCloud className="w-4 h-4" />
                  )}
                  {offlineCount === readyCount ? 'Offline ready' : 'Save offline'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const slug = book.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'audiobook';
                    void downloadWithAuth(`/api/books/${book.id}/export`, `${slug}.m4b`);
                  }}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  Download M4B
                </button>

                {audiobookshelfConfigured && onSendToAudiobookshelf && (
                  <button
                    type="button"
                    disabled={!isOnline || book.audiobookshelfStatus === 'uploading'}
                    onClick={() => void onSendToAudiobookshelf(book)}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {book.audiobookshelfStatus === 'uploading' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <BookUp className="w-4 h-4 text-[#0F766E] dark:text-teal-400" />
                    )}
                    {book.audiobookshelfStatus === 'uploading'
                      ? 'Sending to ABS…'
                      : book.audiobookshelfStatus === 'synced'
                      ? 'Re-send to ABS'
                      : 'Send to Audiobookshelf'}
                  </button>
                )}
              </>
            )}

            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-slate-500 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-4 h-4" />
                Delete
              </button>
            ) : (
              <div className="inline-flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onDeleteBook(book)}
                  className="rounded-lg bg-red-600 px-3 py-2 text-xs font-medium text-white hover:bg-red-700 cursor-pointer"
                >
                  Confirm delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="rounded-lg px-2.5 py-2 text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>

          {/* Narration settings strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div>
              <label htmlFor="book-voice" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                Narrator voice
              </label>
              <select
                id="book-voice"
                value={book.voice}
                onChange={(e) => onUpdateBookSettings({ voice: e.target.value as VoiceId })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
              >
                {voices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.genderLabel})
                    {v.kind === 'clone' ? ' · Clone' : v.kind === 'model' ? ' · Model' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="book-style" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                Delivery style
              </label>
              <select
                id="book-style"
                value={book.style}
                onChange={(e) => onUpdateBookSettings({ style: e.target.value as NarrationStyleId })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
              >
                {styles.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <label htmlFor="book-speed" className="font-medium text-slate-500 dark:text-slate-400">
                  Synthesis speed
                </label>
                <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  {book.speed.toFixed(2)}×
                </span>
              </div>
              <input
                id="book-speed"
                type="range"
                min={0.6}
                max={1.8}
                step={0.05}
                value={book.speed}
                onChange={(e) => onUpdateBookSettings({ speed: Number(e.target.value) })}
                className="folio-range w-full mt-2"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <label htmlFor="book-pitch" className="font-medium text-slate-500 dark:text-slate-400">
                  Synthesis pitch
                </label>
                <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  {book.pitch > 0 ? `+${book.pitch}` : book.pitch} st
                </span>
              </div>
              <input
                id="book-pitch"
                type="range"
                min={-6}
                max={6}
                step={1}
                value={book.pitch}
                onChange={(e) => onUpdateBookSettings({ pitch: Number(e.target.value) })}
                className="folio-range w-full mt-2"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Chapters section */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Chapters
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Stream plays immediately or convert to save M4B files
          </span>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {book.chapters.map((chapter) => {
            const isCurrent = activeBookId === book.id && activeChapterIndex === chapter.index;
            const key = audioKey(book.id, chapter.index);
            const isSavedOffline = offlineKeys.has(key);
            const isSavingThis = savingOfflineKey === key;
            const isExpanded = expandedChapter === chapter.index;

            return (
              <div
                key={chapter.index}
                className={`transition-colors ${
                  isCurrent ? 'bg-teal-50/50 dark:bg-teal-950/20' : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/30'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-3.5">
                  <div className="flex items-start gap-3.5 min-w-0 flex-1">
                    <span className="font-mono text-xs tabular-nums text-slate-400 pt-1 w-6 shrink-0">
                      {String(chapter.index + 1).padStart(2, '0')}
                    </span>
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => setExpandedChapter(isExpanded ? null : chapter.index)}
                        className="text-left text-sm font-medium text-slate-900 dark:text-slate-100 hover:text-[#0F766E] dark:hover:text-teal-400 transition-colors cursor-pointer truncate block max-w-full"
                      >
                        {chapter.title}
                      </button>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="tabular-nums">{formatNumber(chapter.wordCount)} words</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatDuration(chapter.durationSeconds || chapter.estimatedSeconds)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            chapter.status === 'ready'
                              ? 'text-[#0F766E] dark:text-teal-400 font-medium'
                              : chapter.status === 'error'
                              ? 'text-red-600 dark:text-red-400 font-medium'
                              : chapter.status === 'generating'
                              ? 'text-amber-600 dark:text-amber-400 font-medium'
                              : ''
                          }
                        >
                          {isCurrent && isStreamingLive ? 'Streaming live' : STATUS_LABEL[chapter.status]}
                        </span>
                        {chapter.audioBytes ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{formatBytes(chapter.audioBytes)}</span>
                          </>
                        ) : null}
                        {isSavedOffline && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#0F766E] dark:text-teal-400">Offline</span>
                          </>
                        )}
                      </div>
                      {chapter.error && (
                        <p className="mt-1 text-xs text-red-600 dark:text-red-400">{chapter.error}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 pl-9 sm:pl-0 shrink-0">
                    {chapter.status === 'ready' || isSavedOffline ? (
                      <button
                        type="button"
                        onClick={() => onPlayChapter(book, chapter)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0D655E] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {isCurrent && isPlaying ? (
                          <Pause className="w-3.5 h-3.5 fill-current" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current" />
                        )}
                        {isCurrent && isPlaying ? 'Pause' : 'Play'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!isOnline || chapter.status === 'generating'}
                        onClick={() => onStreamChapter(book, chapter)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0D655E] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {chapter.status === 'generating' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Radio className="w-3.5 h-3.5" />
                        )}
                        Stream
                      </button>
                    )}

                    {chapter.status !== 'ready' && chapter.status !== 'queued' && chapter.status !== 'generating' && (
                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => onConvertChapter(chapter.index)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {chapter.status === 'error' ? (
                          <RotateCcw className="w-3.5 h-3.5" />
                        ) : (
                          <ListPlus className="w-3.5 h-3.5" />
                        )}
                        {chapter.status === 'error' ? 'Retry' : 'Queue'}
                      </button>
                    )}

                    {chapter.status === 'ready' && (
                      <>
                        <button
                          type="button"
                          onClick={() => onToggleOfflineChapter(book, chapter)}
                          disabled={isSavingThis}
                          title={isSavedOffline ? 'Remove offline copy' : 'Save for offline playback'}
                          aria-label={isSavedOffline ? 'Remove offline copy' : 'Save offline'}
                          className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                            isSavedOffline
                              ? 'text-[#0F766E] dark:text-teal-400 hover:bg-teal-100/70 dark:hover:bg-teal-900/40'
                              : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {isSavingThis ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : isSavedOffline ? (
                            <BookmarkCheck className="w-4 h-4" />
                          ) : (
                            <DownloadCloud className="w-4 h-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const slug = book.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'chapter';
                            void downloadWithAuth(
                              `/api/books/${book.id}/chapters/${chapter.index}/audio?download=1`,
                              `${slug}-ch${chapter.index + 1}.m4b`,
                            );
                          }}
                          title="Download chapter M4B"
                          aria-label="Download chapter M4B"
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => setExpandedChapter(isExpanded ? null : chapter.index)}
                      aria-label={isExpanded ? 'Hide chapter text' : 'Preview chapter text'}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="px-5 sm:pl-[58px] pb-5 pt-1">
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 p-4 max-h-64 overflow-y-auto">
                      <p className="font-serif text-sm leading-7 text-slate-700 dark:text-slate-300 whitespace-pre-line">
                        {chapter.text}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
