import React, { useRef, useState } from 'react';
import {
  Play,
  Square,
  Loader2,
  Volume2,
  Mic,
  Upload,
  Trash2,
  Download,
  FileAudio,
  Cpu,
  X,
  CircleDot,
} from 'lucide-react';
import type { BaseVoiceId, NarrationStyleId, StylePreset, VoiceId, VoiceOption } from '../types.ts';
import { apiFetch, downloadWithAuth } from '../lib/api.ts';
import { formatBytes } from '../lib/format.ts';

interface VoicesViewProps {
  voices: VoiceOption[];
  styles: StylePreset[];
  apiConfigured: boolean;
  onVoicesChange: (voices: VoiceOption[]) => void;
  onNotify: (message: string, type?: 'info' | 'error') => void;
}

const BASE_VOICES: { id: BaseVoiceId; label: string }[] = [
  { id: 'Kore', label: 'Kore (Warm alto)' },
  { id: 'Charon', label: 'Charon (Deep baritone)' },
  { id: 'Zephyr', label: 'Zephyr (Airy soprano)' },
  { id: 'Puck', label: 'Puck (Lively tenor)' },
  { id: 'Fenrir', label: 'Fenrir (Rich bass-baritone)' },
];

export const VoicesView: React.FC<VoicesViewProps> = ({
  voices,
  styles,
  apiConfigured,
  onVoicesChange,
  onNotify,
}) => {
  const [selectedStyle, setSelectedStyle] = useState<NarrationStyleId>('natural');
  const [speed, setSpeed] = useState(1.0);
  const [pitch, setPitch] = useState(0);
  const [customLine, setCustomLine] = useState(
    'It was a clear afternoon along the breakwater, and every page felt worth lingering over.',
  );
  const [loadingVoice, setLoadingVoice] = useState<VoiceId | null>(null);
  const [playingVoice, setPlayingVoice] = useState<VoiceId | null>(null);
  const [playingSampleId, setPlayingSampleId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  // Clone voice modal state
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloneName, setCloneName] = useState('');
  const [cloneFile, setCloneFile] = useState<File | null>(null);
  const [cloneNotes, setCloneNotes] = useState('');
  const [cloneStyleHint, setCloneStyleHint] = useState('');
  const [cloneSubmitting, setCloneSubmitting] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  // Upload voice model modal state
  const [modelOpen, setModelOpen] = useState(false);
  const [modelName, setModelName] = useState('');
  const [modelFile, setModelFile] = useState<File | null>(null);
  const [modelBaseVoice, setModelBaseVoice] = useState<BaseVoiceId>('Kore');
  const [modelDirective, setModelDirective] = useState('');
  const [modelNotes, setModelNotes] = useState('');
  const [modelSubmitting, setModelSubmitting] = useState(false);

  const stopPreview = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setPlayingVoice(null);
    setPlayingSampleId(null);
  };

  const auditionVoice = async (voice: VoiceOption) => {
    if (playingVoice === voice.id) {
      stopPreview();
      return;
    }
    stopPreview();
    setLoadingVoice(voice.id);
    setError(null);

    try {
      const res = await apiFetch('/api/voices/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voice: voice.id,
          style: selectedStyle,
          speed,
          pitch,
          text: customLine.trim() || voice.sampleLine,
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({ error: 'Failed to synthesize voice preview.' }));
        setError(errData.error || 'Failed to synthesize voice preview.');
        setLoadingVoice(null);
        return;
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => stopPreview();
      audio.onerror = () => stopPreview();
      await audio.play();
      setPlayingVoice(voice.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to preview voice.');
    } finally {
      setLoadingVoice(null);
    }
  };

  const playReferenceSample = async (voice: VoiceOption) => {
    if (playingSampleId === voice.id) {
      stopPreview();
      return;
    }
    stopPreview();
    try {
      const res = await apiFetch(`/api/voices/${voice.id}/sample`);
      if (!res.ok) throw new Error('Could not load reference sample.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => stopPreview();
      audio.onerror = () => stopPreview();
      await audio.play();
      setPlayingSampleId(voice.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to play reference audio.', 'error');
    }
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordedChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordedChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const ext = blob.type.includes('ogg') ? 'ogg' : 'webm';
        setCloneFile(new File([blob], `voice-recording.${ext}`, { type: blob.type }));
        setIsRecording(false);
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      onNotify('Microphone permission is required to record a voice sample.', 'error');
    }
  };

  const stopRecording = () => {
    mediaRecorderRef.current?.stop();
  };

  const handleCloneSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloneFile || !cloneName.trim()) return;
    setCloneSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('sample', cloneFile);
      fd.append('name', cloneName.trim());
      if (cloneStyleHint.trim()) fd.append('styleDirective', cloneStyleHint.trim());
      if (cloneNotes.trim()) fd.append('notes', cloneNotes.trim());

      const res = await apiFetch('/api/voices/clone', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Voice clone creation failed.', 'error');
        setCloneSubmitting(false);
        return;
      }
      onVoicesChange(data.voices as VoiceOption[]);
      setCloneOpen(false);
      setCloneName('');
      setCloneFile(null);
      setCloneNotes('');
      setCloneStyleHint('');
      onNotify(`Created cloned voice profile "${data.voice.name}".`);
    } catch {
      onNotify('Network error while uploading voice sample.', 'error');
    } finally {
      setCloneSubmitting(false);
    }
  };

  const handleModelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modelFile || !modelName.trim()) return;
    setModelSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('model', modelFile);
      fd.append('name', modelName.trim());
      fd.append('baseVoice', modelBaseVoice);
      if (modelDirective.trim()) fd.append('styleDirective', modelDirective.trim());
      if (modelNotes.trim()) fd.append('notes', modelNotes.trim());

      const res = await apiFetch('/api/voices/model', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Model upload failed.', 'error');
        setModelSubmitting(false);
        return;
      }
      onVoicesChange(data.voices as VoiceOption[]);
      setModelOpen(false);
      setModelName('');
      setModelFile(null);
      setModelDirective('');
      setModelNotes('');
      onNotify(`Uploaded voice model "${data.voice.name}".`);
    } catch {
      onNotify('Network error while uploading model file.', 'error');
    } finally {
      setModelSubmitting(false);
    }
  };

  const handleDeleteCustomVoice = async (voice: VoiceOption) => {
    try {
      const res = await apiFetch(`/api/voices/${voice.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not remove voice.', 'error');
        return;
      }
      onVoicesChange(data.voices as VoiceOption[]);
      onNotify(`Removed "${voice.name}".`);
    } catch {
      onNotify('Failed to delete custom voice.', 'error');
    }
  };

  const customVoices = voices.filter((v) => v.kind === 'clone' || v.kind === 'model');
  const builtinVoices = voices.filter((v) => !v.kind || v.kind === 'builtin');

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Voice studio
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Audition narrators, clone a voice from a short sample, or store custom local voice models.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setCloneOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#0D655E] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Mic className="w-4 h-4" />
            Clone voice
          </button>
          <button
            type="button"
            onClick={() => setModelOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            Upload model
          </button>
        </div>
      </div>

      {!apiConfigured && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
          Speech synthesis requires <code className="font-mono text-xs">GEMINI_API_KEY</code> on the server.
        </div>
      )}

      {/* Audition tuning panel */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
        <div>
          <label htmlFor="preview-text" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
            Sample line
          </label>
          <textarea
            id="preview-text"
            rows={2}
            maxLength={280}
            value={customLine}
            onChange={(e) => setCustomLine(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/50 px-3.5 py-2.5 font-serif text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40 resize-none"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div>
            <label htmlFor="studio-style" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Narration style
            </label>
            <select
              id="studio-style"
              value={selectedStyle}
              onChange={(e) => setSelectedStyle(e.target.value as NarrationStyleId)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
            >
              {styles.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} — {s.description}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <label htmlFor="studio-speed" className="font-medium text-slate-600 dark:text-slate-400">
                Pacing speed
              </label>
              <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                {speed.toFixed(2)}×
              </span>
            </div>
            <input
              id="studio-speed"
              type="range"
              min={0.6}
              max={1.8}
              step={0.05}
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              className="folio-range w-full mt-2.5"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <label htmlFor="studio-pitch" className="font-medium text-slate-600 dark:text-slate-400">
                Voice register / pitch
              </label>
              <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                {pitch > 0 ? `+${pitch}` : pitch} st
              </span>
            </div>
            <input
              id="studio-pitch"
              type="range"
              min={-6}
              max={6}
              step={1}
              value={pitch}
              onChange={(e) => setPitch(Number(e.target.value))}
              className="folio-range w-full mt-2.5"
            />
          </div>
        </div>

        {error && (
          <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded-lg px-3 py-2">
            {error}
          </p>
        )}
      </div>

      {/* Custom clones & uploaded voice models */}
      {customVoices.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Custom voices &amp; uploaded models
          </h2>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
            {customVoices.map((voice) => {
              const isLoading = loadingVoice === voice.id;
              const isPlaying = playingVoice === voice.id;
              const isSamplePlaying = playingSampleId === voice.id;
              return (
                <div
                  key={voice.id}
                  className="flex flex-col md:flex-row md:items-center justify-between gap-4 px-6 py-5"
                >
                  <div className="flex items-start gap-4 min-w-0">
                    <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 text-[#0F766E] dark:text-teal-400 flex items-center justify-center shrink-0">
                      {voice.kind === 'clone' ? (
                        <FileAudio className="w-4 h-4" />
                      ) : (
                        <Cpu className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2">
                        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                          {voice.name}
                        </h3>
                        <span className="text-xs text-slate-400" aria-hidden="true">·</span>
                        <span className="text-xs font-medium text-[#0F766E] dark:text-teal-400">
                          {voice.kind === 'clone' ? 'Voice clone' : 'Uploaded model'}
                        </span>
                        <span className="text-xs text-slate-400" aria-hidden="true">·</span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {voice.genderLabel}
                        </span>
                        {voice.baseVoice && (
                          <>
                            <span className="text-xs text-slate-400" aria-hidden="true">·</span>
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              Base: {voice.baseVoice}
                            </span>
                          </>
                        )}
                      </div>
                      {voice.styleDirective && (
                        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                          {voice.styleDirective}
                        </p>
                      )}
                      {voice.kind === 'model' && voice.modelFileName && (
                        <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {voice.modelFileName} · {formatBytes(voice.modelBytes)}
                          {voice.modelSha256 ? ` · SHA-256 ${voice.modelSha256.slice(0, 12)}…` : ''}
                        </p>
                      )}
                      {voice.referenceTranscript && (
                        <p className="mt-1 font-serif italic text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                          &ldquo;{voice.referenceTranscript}&rdquo;
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {voice.hasSampleAudio && (
                      <button
                        type="button"
                        onClick={() => void playReferenceSample(voice)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                      >
                        {isSamplePlaying ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3" />}
                        {isSamplePlaying ? 'Stop ref' : 'Reference'}
                      </button>
                    )}

                    {voice.kind === 'model' && (
                      <button
                        type="button"
                        onClick={() => {
                          void downloadWithAuth(
                            `/api/voices/${voice.id}/model`,
                            voice.modelFileName || 'voice-model.bin',
                          ).catch((e) => onNotify(e.message, 'error'));
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void auditionVoice(voice)}
                      disabled={loadingVoice !== null && !isLoading}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        isPlaying
                          ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                          : 'bg-[#0F766E] text-white hover:bg-[#0D655E]'
                      }`}
                    >
                      {isLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : isPlaying ? (
                        <Square className="w-3 h-3 fill-current" />
                      ) : (
                        <Play className="w-3 h-3 fill-current" />
                      )}
                      {isPlaying ? 'Stop' : 'Preview'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleDeleteCustomVoice(voice)}
                      aria-label={`Delete ${voice.name}`}
                      className="p-2 rounded-lg text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Built-in voices list */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Built-in narrators
        </h2>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {builtinVoices.map((voice) => {
            const isLoading = loadingVoice === voice.id;
            const isPlaying = playingVoice === voice.id;
            return (
              <div
                key={voice.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-6 py-5 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
              >
                <div className="flex items-start gap-4 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-teal-50 dark:bg-teal-950/50 text-[#0F766E] dark:text-teal-400 flex items-center justify-center shrink-0">
                    <Volume2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2">
                      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                        {voice.name}
                      </h3>
                      <span className="text-xs text-slate-400" aria-hidden="true">·</span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">{voice.genderLabel}</span>
                      <span className="text-xs text-slate-400" aria-hidden="true">·</span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">{voice.tone}</span>
                    </div>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                      Best for {voice.bestFor.toLowerCase()}.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void auditionVoice(voice)}
                  disabled={loadingVoice !== null && !isLoading}
                  className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    isPlaying
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'bg-[#0F766E] text-white hover:bg-[#0D655E]'
                  } disabled:opacity-50`}
                >
                  {isLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : isPlaying ? (
                    <Square className="w-3.5 h-3.5 fill-current" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current" />
                  )}
                  {isLoading ? 'Generating' : isPlaying ? 'Stop' : 'Preview'}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Clone Voice Modal */}
      {cloneOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="clone-modal-title"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 id="clone-modal-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  Clone a voice from audio
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Analyzes your reference clip to build a matching narrator persona
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCloneOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close clone dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCloneSubmit} className="p-6 space-y-4">
              <div>
                <label htmlFor="clone-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Voice name
                </label>
                <input
                  id="clone-name"
                  type="text"
                  required
                  value={cloneName}
                  onChange={(e) => setCloneName(e.target.value)}
                  placeholder="e.g. Evening Narrator"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Reference audio sample (10–30s clear speech recommended)
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-3 py-3 text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-[#0F766E] cursor-pointer">
                    <Upload className="w-4 h-4 text-[#0F766E]" />
                    <span>Upload audio</span>
                    <input
                      type="file"
                      accept=".wav,.mp3,.webm,.m4a,.ogg,.flac,audio/*"
                      className="sr-only"
                      onChange={(e) => setCloneFile(e.target.files?.[0] || null)}
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => (isRecording ? stopRecording() : void startRecording())}
                    className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-3 text-xs font-medium cursor-pointer transition-colors ${
                      isRecording
                        ? 'border-red-500 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {isRecording ? <CircleDot className="w-4 h-4" /> : <Mic className="w-4 h-4 text-[#0F766E]" />}
                    {isRecording ? `Stop (${recordSeconds}s)` : 'Record mic'}
                  </button>
                </div>
                {cloneFile && (
                  <p className="text-xs font-mono text-[#0F766E] dark:text-teal-400">
                    Selected: {cloneFile.name} ({formatBytes(cloneFile.size)})
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="clone-directive" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Optional vocal direction override
                </label>
                <input
                  id="clone-directive"
                  type="text"
                  value={cloneStyleHint}
                  onChange={(e) => setCloneStyleHint(e.target.value)}
                  placeholder="Leave blank to auto-detect from audio sample"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
              </div>

              <div>
                <label htmlFor="clone-notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Notes
                </label>
                <input
                  id="clone-notes"
                  type="text"
                  value={cloneNotes}
                  onChange={(e) => setCloneNotes(e.target.value)}
                  placeholder="Optional description or source note"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setCloneOpen(false)}
                  className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!cloneFile || !cloneName.trim() || cloneSubmitting}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D655E] disabled:opacity-50 cursor-pointer"
                >
                  {cloneSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {cloneSubmitting ? 'Analyzing & saving' : 'Create voice clone'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Upload Voice Model Modal */}
      {modelOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="model-modal-title"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 id="model-modal-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  Upload local voice model
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Store Piper (.onnx), SafeTensors, PyTorch (.pth/.pt), or config files in DATA_DIR
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModelOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close model upload dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleModelSubmit} className="p-6 space-y-4">
              <div>
                <label htmlFor="model-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Display name
                </label>
                <input
                  id="model-name"
                  type="text"
                  required
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  placeholder="e.g. Piper en_US-libritts-high"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <label className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center hover:border-[#0F766E] cursor-pointer">
                <Cpu className="w-5 h-5 text-[#0F766E] mb-2" />
                <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {modelFile ? modelFile.name : 'Choose model file (.onnx, .safetensors, .pth, .pt, .bin, .json)'}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {modelFile ? formatBytes(modelFile.size) : 'Up to 250 MB per file · SHA-256 fingerprint saved automatically'}
                </span>
                <input
                  type="file"
                  accept=".onnx,.safetensors,.pth,.pt,.bin,.json"
                  className="sr-only"
                  onChange={(e) => setModelFile(e.target.files?.[0] || null)}
                />
              </label>

              <div>
                <label htmlFor="model-base" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Active cloud synthesis voice pairing
                </label>
                <select
                  id="model-base"
                  value={modelBaseVoice}
                  onChange={(e) => setModelBaseVoice(e.target.value as BaseVoiceId)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                >
                  {BASE_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Uploaded model weights are saved in your Docker volume for local engines; active in-app playback uses the paired voice above.
                </p>
              </div>

              <div>
                <label htmlFor="model-directive" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Voice style prompt
                </label>
                <input
                  id="model-directive"
                  type="text"
                  value={modelDirective}
                  onChange={(e) => setModelDirective(e.target.value)}
                  placeholder="e.g. Crisp, measured studio tone"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModelOpen(false)}
                  className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!modelFile || !modelName.trim() || modelSubmitting}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D655E] disabled:opacity-50 cursor-pointer"
                >
                  {modelSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {modelSubmitting ? 'Uploading' : 'Save model'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
