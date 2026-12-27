import React, { useEffect, useRef, useState } from 'react';
import { Upload, X, FileText, Loader2, Check } from 'lucide-react';
import type { Book, NarrationStyleId, StylePreset, TtsProvider, VoiceId, VoiceOption } from '../types.ts';
import { formatBytes } from '../lib/format.ts';
import { apiFetch } from '../lib/api.ts';

interface UploadModalProps {
  open: boolean;
  onClose: () => void;
  voices: VoiceOption[];
  styles: StylePreset[];
  defaultVoice?: VoiceId;
  ttsProvider?: TtsProvider;
  onUploaded: (created: Book[], autoConvert: boolean, errors: { fileName: string; error: string }[]) => void;
}

export const UploadModal: React.FC<UploadModalProps> = ({
  open,
  onClose,
  voices,
  styles,
  defaultVoice,
  ttsProvider = 'gemini',
  onUploaded,
}) => {
  const isLocal = ttsProvider === 'local';
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [voice, setVoice] = useState<VoiceId>(defaultVoice || voices[0]?.id || 'Kore');
  const [style, setStyle] = useState<NarrationStyleId>('natural');
  const [speed, setSpeed] = useState(1.0);
  const [pitch, setPitch] = useState(0);
  const [autoConvert, setAutoConvert] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setVoice((prev) => {
      if (defaultVoice && voices.some((v) => v.id === defaultVoice)) {
        return voices.some((v) => v.id === prev) ? prev : defaultVoice;
      }
      if (voices.some((v) => v.id === prev)) return prev;
      return defaultVoice || voices[0]?.id || prev;
    });
  }, [open, defaultVoice, voices]);

  if (!open) return null;

  const addFiles = (incoming: FileList | null) => {
    if (!incoming) return;
    const valid = Array.from(incoming).filter((f) => /\.(epub|txt)$/i.test(f.name));
    if (valid.length < incoming.length) {
      setError('Some files were skipped. Only .epub and .txt files are supported.');
    } else {
      setError(null);
    }
    setFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}-${f.size}`));
      const next = [...prev];
      for (const f of valid) {
        const key = `${f.name}-${f.size}`;
        if (!seen.has(key) && next.length < 20) {
          seen.add(key);
          next.push(f);
        }
      }
      return next;
    });
  };

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (files.length === 0) {
      setError('Add at least one EPUB or TXT file to continue.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const formData = new FormData();
      files.forEach((file) => formData.append('files', file));
      formData.append('voice', voice);
      formData.append('style', style);
      formData.append('speed', String(speed));
      formData.append('pitch', String(pitch));
      formData.append('autoConvert', String(autoConvert));

      const res = await apiFetch('/api/books/upload', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Upload failed.');
        setSubmitting(false);
        return;
      }

      setFiles([]);
      setSubmitting(false);
      onUploaded((data.created || []) as Book[], autoConvert, data.errors || []);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error while uploading.');
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
    >
      <div className="w-full max-w-xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 id="upload-modal-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Add books to library
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Upload one or multiple .epub or .txt files (up to 20 per batch)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upload dialog"
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              addFiles(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`rounded-xl border border-dashed p-7 text-center cursor-pointer transition-colors ${
              isDragging
                ? 'border-[#0F766E] bg-teal-50/70 dark:bg-teal-950/30'
                : 'border-slate-300 dark:border-slate-700 hover:border-[#0F766E] hover:bg-slate-50 dark:hover:bg-slate-800/40'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".epub,.txt"
              multiple
              className="sr-only"
              onChange={(e) => addFiles(e.target.files)}
            />
            <Upload className="w-6 h-6 mx-auto text-[#0F766E] dark:text-teal-400" />
            <p className="mt-2.5 text-sm font-medium text-slate-900 dark:text-slate-100">
              Drop EPUB files here, or click to browse
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Chapters, titles, and embedded covers are extracted automatically
            </p>
          </div>

          {files.length > 0 && (
            <div className="space-y-1.5 max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border-t border-b border-slate-100 dark:border-slate-800 py-1">
              {files.map((file, idx) => (
                <div
                  key={`${file.name}-${file.size}`}
                  className="flex items-center justify-between gap-3 py-2 text-sm"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                    <span className="truncate text-slate-800 dark:text-slate-200">{file.name}</span>
                    <span className="text-xs font-mono tabular-nums text-slate-400 shrink-0">
                      {formatBytes(file.size)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeFile(idx);
                    }}
                    aria-label={`Remove ${file.name}`}
                    className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="upload-voice" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Default voice
              </label>
              <select
                id="upload-voice"
                value={voice}
                onChange={(e) => setVoice(e.target.value as VoiceId)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
              >
                {voices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {isLocal
                      ? `${v.name} (${v.id}) — ${v.genderLabel}`
                      : `${v.name} — ${v.genderLabel}${v.kind === 'clone' ? ' (Clone)' : v.kind === 'model' ? ' (Model)' : ''}`}
                  </option>
                ))}
              </select>
            </div>

            {isLocal ? (
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <label htmlFor="upload-speed" className="font-medium text-slate-700 dark:text-slate-300">
                    Speed
                  </label>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {speed.toFixed(2)}×
                  </span>
                </div>
                <input
                  id="upload-speed"
                  type="range"
                  min={0.6}
                  max={1.8}
                  step={0.05}
                  value={speed}
                  onChange={(e) => setSpeed(Number(e.target.value))}
                  className="folio-range w-full mt-2"
                />
              </div>
            ) : (
              <div>
                <label htmlFor="upload-style" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Reading style
                </label>
                <select
                  id="upload-style"
                  value={style}
                  onChange={(e) => setStyle(e.target.value as NarrationStyleId)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
                >
                  {styles.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {!isLocal && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <label htmlFor="upload-speed" className="font-medium text-slate-700 dark:text-slate-300">
                    Speed
                  </label>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {speed.toFixed(2)}×
                  </span>
                </div>
                <input
                  id="upload-speed"
                  type="range"
                  min={0.6}
                  max={1.8}
                  step={0.05}
                  value={speed}
                  onChange={(e) => setSpeed(Number(e.target.value))}
                  className="folio-range w-full"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <label htmlFor="upload-pitch" className="font-medium text-slate-700 dark:text-slate-300">
                    Pitch
                  </label>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {pitch > 0 ? `+${pitch}` : pitch} st
                  </span>
                </div>
                <input
                  id="upload-pitch"
                  type="range"
                  min={-6}
                  max={6}
                  step={1}
                  value={pitch}
                  onChange={(e) => setPitch(Number(e.target.value))}
                  className="folio-range w-full"
                />
              </div>
            </div>
          )}

          <label className="flex items-center gap-3 cursor-pointer select-none pt-1">
            <button
              type="button"
              role="checkbox"
              aria-checked={autoConvert}
              onClick={() => setAutoConvert((v) => !v)}
              className={`w-5 h-5 rounded flex items-center justify-center border transition-colors ${
                autoConvert
                  ? 'bg-[#0F766E] border-[#0F766E] text-white'
                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
              }`}
            >
              {autoConvert && <Check className="w-3.5 h-3.5" />}
            </button>
            <span className="text-sm text-slate-700 dark:text-slate-300">
              Immediately queue all chapters for batch conversion
            </span>
          </label>

          {error && (
            <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || files.length === 0}
              className="px-4 py-2 rounded-lg text-sm font-medium text-white bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-2 cursor-pointer"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              {files.length > 1 ? `Add ${files.length} books` : 'Add book'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
