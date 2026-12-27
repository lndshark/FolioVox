import React, { useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  SlidersHorizontal,
  BookmarkCheck,
  DownloadCloud,
  Loader2,
  Radio,
} from 'lucide-react';
import type { Book, Chapter } from '../types.ts';
import { BookCover } from './BookCover.tsx';
import { formatDuration } from '../lib/format.ts';

interface PlayerBarProps {
  book: Book | null;
  chapter: Chapter | null;
  isPlaying: boolean;
  isBuffering: boolean;
  isStreamingLive: boolean;
  currentTime: number;
  duration: number;
  speed: number;
  pitch: number;
  volume: number;
  muted: boolean;
  isOfflineSaved: boolean;
  savingOffline: boolean;
  pitchProcessing: boolean;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onSkipRelative: (deltaSeconds: number) => void;
  onPrevChapter: () => void;
  onNextChapter: () => void;
  hasPrevChapter: boolean;
  hasNextChapter: boolean;
  onSpeedChange: (speed: number) => void;
  onPitchChange: (pitch: number) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onToggleOffline: () => void;
  onOpenBook: () => void;
}

const SPEED_OPTIONS = [0.75, 0.9, 1.0, 1.15, 1.25, 1.5, 1.75, 2.0];

export const PlayerBar: React.FC<PlayerBarProps> = ({
  book,
  chapter,
  isPlaying,
  isBuffering,
  isStreamingLive,
  currentTime,
  duration,
  speed,
  pitch,
  volume,
  muted,
  isOfflineSaved,
  savingOffline,
  pitchProcessing,
  onTogglePlay,
  onSeek,
  onSkipRelative,
  onPrevChapter,
  onNextChapter,
  hasPrevChapter,
  hasNextChapter,
  onSpeedChange,
  onPitchChange,
  onVolumeChange,
  onToggleMute,
  onToggleOffline,
  onOpenBook,
}) => {
  const [showAudioPopover, setShowAudioPopover] = useState(false);

  if (!book || !chapter) return null;

  const progressMax = Math.max(duration || 0, currentTime || 0, 1);

  return (
    <footer className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md">
      {/* Slim top scrub line for quick mobile progress glance */}
      <div className="h-1 w-full bg-slate-100 dark:bg-slate-800 sm:hidden">
        <div
          className="h-full bg-[#0F766E] transition-all duration-150"
          style={{ width: `${Math.min(100, (currentTime / progressMax) * 100)}%` }}
        />
      </div>

      <div className="mx-auto flex h-[76px] items-center justify-between gap-4 px-4 sm:px-6 lg:pl-[264px]">
        {/* Left: Active book & chapter */}
        <button
          type="button"
          onClick={onOpenBook}
          className="flex items-center gap-3 min-w-0 max-w-[260px] sm:max-w-[300px] text-left cursor-pointer group"
        >
          <BookCover book={book} compact className="h-11 w-9 rounded shrink-0" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate group-hover:text-[#0F766E] dark:group-hover:text-teal-400 transition-colors">
              {chapter.title}
            </p>
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 truncate">
              {isStreamingLive ? (
                <span className="inline-flex items-center gap-1 text-[#0F766E] dark:text-teal-400 font-medium">
                  <Radio className="w-3 h-3" />
                  Streaming live
                </span>
              ) : (
                <span className="truncate">{book.title}</span>
              )}
              {pitchProcessing && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Tuning pitch</span>
                </>
              )}
            </div>
          </div>
        </button>

        {/* Center: Transport + timeline */}
        <div className="flex flex-col items-center gap-1.5 flex-1 max-w-xl">
          <div className="flex items-center gap-1 sm:gap-2">
            <button
              type="button"
              onClick={onPrevChapter}
              disabled={!hasPrevChapter}
              aria-label="Previous chapter"
              className="hidden sm:inline-flex p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
            >
              <SkipBack className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => onSkipRelative(-15)}
              disabled={isStreamingLive}
              aria-label="Rewind 15 seconds"
              className="hidden sm:inline-flex items-center gap-0.5 p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span className="text-[10px] font-mono tabular-nums">15</span>
            </button>

            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#0F766E] text-white hover:bg-[#0D655E] transition-colors cursor-pointer shrink-0"
            >
              {isBuffering ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => onSkipRelative(30)}
              disabled={isStreamingLive}
              aria-label="Forward 30 seconds"
              className="hidden sm:inline-flex items-center gap-0.5 p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
            >
              <RotateCw className="w-4 h-4" />
              <span className="text-[10px] font-mono tabular-nums">30</span>
            </button>

            <button
              type="button"
              onClick={onNextChapter}
              disabled={!hasNextChapter}
              aria-label="Next chapter"
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
            >
              <SkipForward className="w-4 h-4" />
            </button>
          </div>

          <div className="hidden sm:flex items-center gap-2.5 w-full">
            <span className="w-10 text-right font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              {formatDuration(currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={progressMax}
              step={0.1}
              value={Math.min(currentTime, progressMax)}
              disabled={isStreamingLive}
              onChange={(e) => onSeek(Number(e.target.value))}
              aria-label="Seek position"
              className="folio-range flex-1 disabled:opacity-50"
            />
            <span className="w-10 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              {isStreamingLive ? 'LIVE' : formatDuration(duration)}
            </span>
          </div>
        </div>

        {/* Right: Speed / Pitch popover, Offline save, Volume */}
        <div className="relative flex items-center gap-1 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowAudioPopover((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
            aria-expanded={showAudioPopover}
            aria-label="Adjust playback speed and pitch"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
            <span>{speed.toFixed(2).replace(/\.00$/, '')}×</span>
            {pitch !== 0 && (
              <span className="text-[#0F766E] dark:text-teal-400">
                {pitch > 0 ? `+${pitch}` : pitch}st
              </span>
            )}
          </button>

          {showAudioPopover && (
            <div className="absolute bottom-14 right-0 w-72 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-xl space-y-4">
              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="font-medium text-slate-800 dark:text-slate-200">Playback speed</span>
                  <span className="font-mono tabular-nums text-[#0F766E] dark:text-teal-400">
                    {speed.toFixed(2)}×
                  </span>
                </div>
                <input
                  type="range"
                  min={0.5}
                  max={2.0}
                  step={0.05}
                  value={speed}
                  onChange={(e) => onSpeedChange(Number(e.target.value))}
                  className="folio-range w-full"
                />
                <div className="mt-2 grid grid-cols-4 gap-1">
                  {SPEED_OPTIONS.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => onSpeedChange(opt)}
                      className={`py-1 rounded text-[11px] font-mono tabular-nums transition-colors cursor-pointer ${
                        Math.abs(speed - opt) < 0.01
                          ? 'bg-[#0F766E] text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {opt}×
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="font-medium text-slate-800 dark:text-slate-200">Pitch shift</span>
                  <span className="font-mono tabular-nums text-[#0F766E] dark:text-teal-400">
                    {pitch > 0 ? `+${pitch}` : pitch} semitones
                  </span>
                </div>
                <input
                  type="range"
                  min={-6}
                  max={6}
                  step={1}
                  value={pitch}
                  onChange={(e) => onPitchChange(Number(e.target.value))}
                  className="folio-range w-full"
                />
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-400">
                  <span>Deeper</span>
                  <button
                    type="button"
                    onClick={() => {
                      onSpeedChange(1.0);
                      onPitchChange(0);
                    }}
                    className="text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                  >
                    Reset both
                  </button>
                  <span>Brighter</span>
                </div>
              </div>
            </div>
          )}

          {chapter.status === 'ready' && (
            <button
              type="button"
              onClick={onToggleOffline}
              disabled={savingOffline}
              title={isOfflineSaved ? 'Saved for offline playback' : 'Save chapter for offline playback'}
              aria-label={isOfflineSaved ? 'Remove offline copy' : 'Save offline'}
              className={`hidden md:inline-flex p-2 rounded-lg transition-colors cursor-pointer ${
                isOfflineSaved
                  ? 'text-[#0F766E] dark:text-teal-400 bg-teal-50 dark:bg-teal-950/40'
                  : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {savingOffline ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isOfflineSaved ? (
                <BookmarkCheck className="w-4 h-4" />
              ) : (
                <DownloadCloud className="w-4 h-4" />
              )}
            </button>
          )}

          <div className="hidden lg:flex items-center gap-1.5 pl-1">
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted ? 'Unmute' : 'Mute'}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              {muted || volume === 0 ? (
                <VolumeX className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              aria-label="Volume"
              className="folio-range w-20"
            />
          </div>
        </div>
      </div>
    </footer>
  );
};
