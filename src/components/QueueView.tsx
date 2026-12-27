import React from 'react';
import { Pause, Play, Trash2, RotateCcw, X, ListMusic } from 'lucide-react';
import type { ConversionJob, QueueState } from '../types.ts';

interface QueueViewProps {
  queue: QueueState;
  onPauseToggle: () => void;
  onClearFinished: () => void;
  onRetryJob: (jobId: string) => void;
  onRemoveJob: (jobId: string) => void;
  onOpenBook: (bookId: string) => void;
}

const JOB_STATUS_LABEL: Record<ConversionJob['status'], string> = {
  queued: 'Queued',
  running: 'Converting',
  paused: 'Paused',
  completed: 'Completed',
  error: 'Failed',
  cancelled: 'Cancelled',
};

export const QueueView: React.FC<QueueViewProps> = ({
  queue,
  onPauseToggle,
  onClearFinished,
  onRetryJob,
  onRemoveJob,
  onOpenBook,
}) => {
  const activeCount = queue.jobs.filter((j) => j.status === 'queued' || j.status === 'running').length;
  const completedCount = queue.jobs.filter((j) => j.status === 'completed').length;
  const failedCount = queue.jobs.filter((j) => j.status === 'error').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Conversion queue
          </h1>
          <div className="mt-1 flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
            <span className="tabular-nums">{activeCount} active</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{completedCount} completed</span>
            {failedCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums text-red-600 dark:text-red-400">{failedCount} failed</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onPauseToggle}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            {queue.paused ? <Play className="w-4 h-4 fill-current" /> : <Pause className="w-4 h-4 fill-current" />}
            {queue.paused ? 'Resume queue' : 'Pause queue'}
          </button>
          <button
            type="button"
            onClick={onClearFinished}
            disabled={completedCount === 0 && failedCount === 0}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-4 h-4" />
            Clear finished
          </button>
        </div>
      </div>

      {queue.paused && activeCount > 0 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
          The batch worker is paused. Queued chapters will resume once you click Resume queue.
        </div>
      )}

      {queue.jobs.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center">
          <ListMusic className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
          <h2 className="mt-3 text-base font-medium text-slate-900 dark:text-slate-100">
            No conversion jobs yet
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
            Select chapters inside any book—or choose multiple books in your Library—to queue batch audio conversion.
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[640px]">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-5">Chapter</th>
                <th className="py-3 px-4">Voice</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 w-44">Progress</th>
                <th className="py-3 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {[...queue.jobs].reverse().map((job) => (
                <tr key={job.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                  <td className="py-3 px-5">
                    <button
                      type="button"
                      onClick={() => onOpenBook(job.bookId)}
                      className="text-left group cursor-pointer"
                    >
                      <p className="font-medium text-slate-900 dark:text-slate-100 group-hover:text-[#0F766E] dark:group-hover:text-teal-400">
                        {job.chapterTitle}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-xs">
                        {job.bookTitle}
                      </p>
                    </button>
                    {job.error && (
                      <p className="mt-1 text-xs text-red-600 dark:text-red-400">{job.error}</p>
                    )}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                    <span>{job.voice}</span>
                    <span className="text-slate-400"> · </span>
                    <span className="font-mono tabular-nums">{job.speed.toFixed(2)}×</span>
                    {job.pitch !== 0 && (
                      <>
                        <span className="text-slate-400"> · </span>
                        <span className="font-mono tabular-nums">
                          {job.pitch > 0 ? `+${job.pitch}` : job.pitch}st
                        </span>
                      </>
                    )}
                  </td>
                  <td className="py-3 px-4 text-xs">
                    <span
                      className={
                        job.status === 'completed'
                          ? 'text-[#0F766E] dark:text-teal-400 font-medium'
                          : job.status === 'running'
                          ? 'text-amber-600 dark:text-amber-400 font-medium'
                          : job.status === 'error'
                          ? 'text-red-600 dark:text-red-400 font-medium'
                          : 'text-slate-500 dark:text-slate-400'
                      }
                    >
                      {JOB_STATUS_LABEL[job.status]}
                    </span>
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-2.5">
                      <div className="h-1.5 flex-1 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            job.status === 'error'
                              ? 'bg-red-500'
                              : 'bg-[#0F766E]'
                          }`}
                          style={{ width: `${job.progress}%` }}
                        />
                      </div>
                      <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 w-9 text-right">
                        {job.progress}%
                      </span>
                    </div>
                  </td>
                  <td className="py-3 px-5 text-right">
                    <div className="inline-flex items-center gap-1">
                      {job.status === 'error' && (
                        <button
                          type="button"
                          onClick={() => onRetryJob(job.id)}
                          aria-label="Retry conversion"
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-[#0F766E] cursor-pointer"
                        >
                          <RotateCcw className="w-4 h-4" />
                        </button>
                      )}
                      {job.status !== 'running' && (
                        <button
                          type="button"
                          onClick={() => onRemoveJob(job.id)}
                          aria-label="Remove job"
                          className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-red-600 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
