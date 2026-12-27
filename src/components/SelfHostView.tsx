import React, { useEffect, useState } from 'react';
import { Copy, Check, HardDrive, Trash2, Container } from 'lucide-react';
import { formatBytes } from '../lib/format.ts';
import { apiFetch } from '../lib/api.ts';

interface DockerFiles {
  dockerfile: string;
  compose: string;
  dockerignore: string;
  envExample: string;
}

interface SelfHostViewProps {
  offlineTotalBytes: number;
  offlineChapterCount: number;
  onClearOfflineCache: () => void;
}

export const SelfHostView: React.FC<SelfHostViewProps> = ({
  offlineTotalBytes,
  offlineChapterCount,
  onClearOfflineCache,
}) => {
  const [files, setFiles] = useState<DockerFiles | null>(null);
  const [activeTab, setActiveTab] = useState<'compose' | 'dockerfile' | 'dockerignore'>('compose');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    apiFetch('/api/docker-files')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setFiles(data);
      })
      .catch(() => {
        // Offline mode: ignore
      });
  }, []);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const quickCmd = 'docker compose up -d --build';
  const currentCode =
    activeTab === 'compose'
      ? files?.compose || ''
      : activeTab === 'dockerfile'
      ? files?.dockerfile || ''
      : files?.dockerignore || '';

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Self-host &amp; offline storage
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Run FolioVox on your own server with Docker and manage chapters cached locally in this browser.
        </p>
      </div>

      {/* Offline Vault Card */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
            <HardDrive className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Offline playback vault
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 tabular-nums">
              {offlineChapterCount} {offlineChapterCount === 1 ? 'chapter' : 'chapters'} stored locally
              <span className="mx-2 text-slate-300 dark:text-slate-600">·</span>
              {formatBytes(offlineTotalBytes)} used in IndexedDB
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClearOfflineCache}
          disabled={offlineChapterCount === 0}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-red-50 hover:border-red-200 hover:text-red-700 dark:hover:bg-red-950/30 dark:hover:text-red-400 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Trash2 className="w-4 h-4" />
          Clear offline audio
        </button>
      </section>

      {/* Docker deployment card */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="p-6 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Container className="w-5 h-5 text-[#0F766E] dark:text-teal-400 mt-0.5 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Deploy with Docker
              </h2>
              <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                Persists EPUB uploads, covers, generated WAVs, and queue state in <code className="font-mono text-xs">/app/data</code>.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void copyText('cmd', quickCmd)}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-3.5 py-2 font-mono text-xs font-medium text-white hover:bg-[#0D655E] transition-colors cursor-pointer whitespace-nowrap"
          >
            {copiedKey === 'cmd' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {quickCmd}
          </button>
        </div>

        <div className="px-6 pt-4 pb-2 flex items-center justify-between gap-4">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            {(
              [
                ['compose', 'docker-compose.yml'],
                ['dockerfile', 'Dockerfile'],
                ['dockerignore', '.dockerignore'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === key
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void copyText(activeTab, currentCode)}
            disabled={!currentCode}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            {copiedKey === activeTab ? <Check className="w-3.5 h-3.5 text-[#0F766E]" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedKey === activeTab ? 'Copied' : 'Copy file'}
          </button>
        </div>

        <div className="px-6 pb-6">
          <pre className="rounded-lg bg-slate-950 text-slate-100 p-4 overflow-x-auto font-mono text-xs leading-6">
            {currentCode || 'Connect to the server to view the bundled Docker configuration files.'}
          </pre>
        </div>
      </section>
    </div>
  );
};
