import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  RefreshCw,
  Search,
  Check,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type {
  BaseVoiceId,
  LocalServerKind,
  LocalTtsEngineInfo,
  NarrationStyleId,
  StylePreset,
  TtsProvider,
  VoiceId,
  VoiceOption,
  VoicesResponse,
} from '../types.ts';
import { apiFetch, downloadWithAuth } from '../lib/api.ts';
import { formatBytes } from '../lib/format.ts';

interface VoicesViewProps {
  voices: VoiceOption[];
  styles: StylePreset[];
  apiConfigured: boolean;
  ttsProvider?: TtsProvider;
  localTtsModel?: string;
  localTtsUrl?: string;
  localTtsVoice?: string;
  localVoicesSource?: 'live' | 'catalog';
  localServerKind?: LocalServerKind;
  localEngines?: LocalTtsEngineInfo[];
  isAdmin?: boolean;
  onVoicesChange: (voices: VoiceOption[]) => void;
  onLocalVoicesUpdated?: (data: VoicesResponse) => void;
  onRefreshVoices?: (force?: boolean) => Promise<void>;
  onSetDefaultLocalVoice?: (voiceId: string) => Promise<void>;
  onNotify: (message: string, type?: 'info' | 'error') => void;
}

const BASE_VOICES: { id: BaseVoiceId; label: string }[] = [
  { id: 'Kore', label: 'Kore (Warm alto)' },
  { id: 'Charon', label: 'Charon (Deep baritone)' },
  { id: 'Zephyr', label: 'Zephyr (Airy soprano)' },
  { id: 'Puck', label: 'Puck (Lively tenor)' },
  { id: 'Fenrir', label: 'Fenrir (Rich bass-baritone)' },
];

const SAFE_LOCAL_VOICE_ID_RE = /^[a-zA-Z0-9_.+-]{1,80}$/;

const DESIGN_OPTIONS: Record<string, string[]> = {
  gender: ['female', 'male', 'neutral'],
  age: ['young adult', 'middle-aged', 'elderly', 'teenager'],
  pitch: ['very low', 'low', 'medium', 'high', 'very high'],
  style: ['narrative', 'calm', 'warm', 'expressive', 'crisp', 'whisper', 'energetic'],
  accent: ['American', 'British', 'Australian', 'Irish', 'Scottish', 'Canadian', 'Indian'],
  dialect: ['standard', 'soft', 'refined', 'casual'],
};

const LANGUAGE_OPTIONS = [
  'Auto',
  'en',
  'en-US',
  'en-GB',
  'en-AU',
  'es',
  'fr',
  'de',
  'it',
  'pt',
  'ja',
  'zh',
  'hi',
];

function formatEndpointHost(rawUrl?: string): string | null {
  if (!rawUrl) return null;
  try {
    return new URL(rawUrl).host;
  } catch {
    return rawUrl;
  }
}

export const VoicesView: React.FC<VoicesViewProps> = ({
  voices,
  styles,
  apiConfigured,
  ttsProvider = 'gemini',
  localTtsModel,
  localTtsUrl,
  localTtsVoice,
  localVoicesSource,
  localServerKind,
  localEngines,
  isAdmin = false,
  onVoicesChange,
  onLocalVoicesUpdated,
  onRefreshVoices,
  onSetDefaultLocalVoice,
  onNotify,
}) => {
  const isLocal = ttsProvider === 'local';
  const modelLower = (localTtsModel || '').toLowerCase();
  const isVoiceStudio =
    isLocal &&
    (localServerKind === 'voicestudio' ||
      modelLower.includes('voicestudio') ||
      modelLower.includes('omnivoice'));
  const isKokoro = isLocal && !isVoiceStudio && modelLower.includes('kokoro');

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

  // Local / Kokoro browser controls
  const [searchQuery, setSearchQuery] = useState('');
  const [accentFilter, setAccentFilter] = useState<'all' | 'american' | 'british' | 'other'>('all');
  const [genderFilter, setGenderFilter] = useState<'all' | 'female' | 'male'>('all');
  const [customVoiceId, setCustomVoiceId] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [savingDefaultId, setSavingDefaultId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingProfileId, setDeletingProfileId] = useState<string | null>(null);

  // Clone voice modal state (used for Gemini analysis clone AND VoiceStudio clone)
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloneName, setCloneName] = useState('');
  const [cloneFile, setCloneFile] = useState<File | null>(null);
  const [cloneNotes, setCloneNotes] = useState('');
  const [cloneStyleHint, setCloneStyleHint] = useState('');
  const [cloneRefText, setCloneRefText] = useState('');
  const [cloneLanguage, setCloneLanguage] = useState('Auto');
  const [cloneSubmitting, setCloneSubmitting] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  // VoiceStudio Design Voice modal state
  const [designOpen, setDesignOpen] = useState(false);
  const [designName, setDesignName] = useState('');
  const [designLanguage, setDesignLanguage] = useState('en');
  const [designInstruct, setDesignInstruct] = useState('');
  const [designSeed, setDesignSeed] = useState('42');
  const [designStates, setDesignStates] = useState<Record<string, string>>({
    gender: 'female',
    age: 'young adult',
    pitch: 'medium',
    style: 'warm',
    accent: 'Australian',
    dialect: '',
  });
  const [designSubmitting, setDesignSubmitting] = useState(false);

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

  useEffect(() => {
    return () => {
      stopPreview();
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
    };
  }, []);

  const auditionVoice = async (voiceId: string, fallbackSampleLine?: string) => {
    if (playingVoice === voiceId) {
      stopPreview();
      return;
    }
    stopPreview();
    setLoadingVoice(voiceId);
    setError(null);

    try {
      const payload = isLocal
        ? {
            voice: voiceId,
            speed,
            text: customLine.trim() || fallbackSampleLine || 'It was a clear afternoon along the breakwater.',
          }
        : {
            voice: voiceId,
            style: selectedStyle,
            speed,
            pitch,
            text: customLine.trim() || fallbackSampleLine,
          };

      const res = await apiFetch('/api/voices/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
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
      setPlayingVoice(voiceId);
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

  const handleRefresh = async () => {
    if (!onRefreshVoices) return;
    setRefreshing(true);
    setError(null);
    try {
      await onRefreshVoices(true);
      onNotify('Refreshed voices from server.');
    } catch {
      onNotify('Could not refresh voices.', 'error');
    } finally {
      setRefreshing(false);
    }
  };

  const handleSetDefault = async (voiceId: string) => {
    if (!onSetDefaultLocalVoice || !isAdmin) return;
    setSavingDefaultId(voiceId);
    setError(null);
    try {
      await onSetDefaultLocalVoice(voiceId);
    } finally {
      setSavingDefaultId(null);
    }
  };

  const trimmedCustomId = customVoiceId.trim();
  const customIdValid = trimmedCustomId.length > 0 && SAFE_LOCAL_VOICE_ID_RE.test(trimmedCustomId);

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

      if (isVoiceStudio) {
        if (cloneRefText.trim()) fd.append('refText', cloneRefText.trim());
        if (cloneStyleHint.trim()) fd.append('instruct', cloneStyleHint.trim());
        if (cloneLanguage) fd.append('language', cloneLanguage);

        const res = await apiFetch('/api/voices/voicestudio/clone', { method: 'POST', body: fd });
        const data = await res.json();
        if (!res.ok) {
          onNotify(data.error || 'VoiceStudio clone failed.', 'error');
          setCloneSubmitting(false);
          return;
        }
        if (onLocalVoicesUpdated) onLocalVoicesUpdated(data as VoicesResponse);
        else onVoicesChange(data.voices as VoiceOption[]);
        setCloneOpen(false);
        setCloneName('');
        setCloneFile(null);
        setCloneRefText('');
        setCloneStyleHint('');
        onNotify(`Created VoiceStudio profile "${data.profile?.name || cloneName.trim()}".`);
        return;
      }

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

  const handleDesignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!designName.trim()) return;
    setDesignSubmitting(true);
    try {
      const cleanStates: Record<string, string> = {};
      for (const [k, v] of Object.entries(designStates)) {
        if (v.trim()) cleanStates[k] = v.trim();
      }
      const parsedSeed = designSeed.trim() ? Number(designSeed.trim()) : 42;
      const res = await apiFetch('/api/voices/voicestudio/design', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: designName.trim(),
          vdStates: cleanStates,
          language: designLanguage || 'Auto',
          instruct: designInstruct.trim() || undefined,
          seed: Number.isFinite(parsedSeed) ? Math.round(parsedSeed) : 42,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Voice design failed.', 'error');
        setDesignSubmitting(false);
        return;
      }
      if (onLocalVoicesUpdated) onLocalVoicesUpdated(data as VoicesResponse);
      else onVoicesChange(data.voices as VoiceOption[]);
      setDesignOpen(false);
      setDesignName('');
      setDesignInstruct('');
      onNotify(`Created designed VoiceStudio profile "${data.profile?.name || designName.trim()}".`);
    } catch {
      onNotify('Network error while designing voice.', 'error');
    } finally {
      setDesignSubmitting(false);
    }
  };

  const handleDeleteVoiceStudioProfile = async (voice: VoiceOption) => {
    setDeletingProfileId(voice.id);
    try {
      const res = await apiFetch(`/api/voices/voicestudio/${encodeURIComponent(voice.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not delete VoiceStudio profile.', 'error');
        return;
      }
      if (onLocalVoicesUpdated) onLocalVoicesUpdated(data as VoicesResponse);
      else onVoicesChange(data.voices as VoiceOption[]);
      setConfirmDeleteId(null);
      onNotify(`Deleted VoiceStudio profile "${voice.name}".`);
    } catch {
      onNotify('Failed to delete VoiceStudio profile.', 'error');
    } finally {
      setDeletingProfileId(null);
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

  const customVoices = voices.filter((v) =>
    isLocal ? v.kind === 'model' : v.kind === 'clone' || v.kind === 'model',
  );
  const builtinVoices = voices.filter((v) => !v.kind || v.kind === 'builtin');

  const voiceStudioProfiles = useMemo(
    () =>
      builtinVoices.filter(
        (v) => v.profileKind === 'clone' || v.profileKind === 'design' || v.profileKind === 'profile',
      ),
    [builtinVoices],
  );
  const voiceStudioAliases = useMemo(
    () =>
      builtinVoices.filter(
        (v) => v.profileKind !== 'clone' && v.profileKind !== 'design' && v.profileKind !== 'profile',
      ),
    [builtinVoices],
  );

  const hasOtherAccent = useMemo(
    () =>
      builtinVoices.some((v) => {
        const a = (v.accent || '').toLowerCase();
        return a.length > 0 && !a.includes('american') && !a.includes('british');
      }),
    [builtinVoices],
  );

  const filteredLocalVoices = useMemo(() => {
    if (!isLocal || isVoiceStudio) return builtinVoices;
    const q = searchQuery.trim().toLowerCase();
    return builtinVoices.filter((v) => {
      const accent = (v.accent || '').toLowerCase();
      if (accentFilter === 'american' && !accent.includes('american')) return false;
      if (accentFilter === 'british' && !accent.includes('british')) return false;
      if (
        accentFilter === 'other' &&
        (!accent || accent.includes('american') || accent.includes('british'))
      ) {
        return false;
      }
      if (genderFilter === 'female' && v.gender !== 'female') return false;
      if (genderFilter === 'male' && v.gender !== 'male') return false;
      if (q) {
        const hay = `${v.name} ${v.id} ${v.accent || ''} ${v.genderLabel} ${v.tone} ${v.bestFor}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [isLocal, isVoiceStudio, builtinVoices, searchQuery, accentFilter, genderFilter]);

  const filteredVsProfiles = useMemo(() => {
    if (!isVoiceStudio) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return voiceStudioProfiles;
    return voiceStudioProfiles.filter((v) =>
      `${v.name} ${v.id} ${v.language || ''} ${v.tone} ${v.profileKind || ''}`.toLowerCase().includes(q),
    );
  }, [isVoiceStudio, voiceStudioProfiles, searchQuery]);

  const endpointHost = formatEndpointHost(localTtsUrl);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {isVoiceStudio
              ? 'VoiceStudio voices'
              : isLocal
                ? isKokoro
                  ? 'Kokoro voices'
                  : 'Local TTS voices'
                : 'Voice studio'}
          </h1>
          {isVoiceStudio ? (
            <div className="mt-1 space-y-0.5">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {localTtsModel || 'tts-1'}
                {endpointHost ? ` · ${endpointHost}` : ''}
                {' · '}
                {voiceStudioProfiles.length} saved profile{voiceStudioProfiles.length === 1 ? '' : 's'}
                {' · '}
                {localVoicesSource === 'live' ? 'Synced live' : 'Ready to connect'}
              </p>
              {localEngines && localEngines.length > 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Engines: {localEngines.map((e) => `${e.name}${e.cloning ? ' (cloning)' : ''}`).join(' · ')}
                </p>
              )}
            </div>
          ) : isLocal ? (
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {localTtsModel || 'local-tts'}
              {endpointHost ? ` · ${endpointHost}` : ''}
              {' · '}
              {localVoicesSource === 'live'
                ? `${builtinVoices.length} live voices from server`
                : 'Built-in Kokoro catalog'}
            </p>
          ) : (
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Audition narrators, clone a voice from a short sample, or store custom local voice models.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isVoiceStudio ? (
            <>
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
                onClick={() => setDesignOpen(true)}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Wand2 className="w-4 h-4" />
                Design voice
              </button>
              <button
                type="button"
                onClick={() => void handleRefresh()}
                disabled={refreshing || !onRefreshVoices}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                title="Refresh voices from VoiceStudio"
              >
                <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </>
          ) : isLocal ? (
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={refreshing || !onRefreshVoices}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#0D655E] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh voices
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setCloneOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#0D655E] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Mic className="w-4 h-4" />
              Clone voice
            </button>
          )}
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
          {isLocal ? (
            <>
              Configure your local TTS server URL in <span className="font-medium">Settings → Engine &amp; Usage</span> to preview and synthesize audio.
            </>
          ) : (
            <>
              Speech synthesis requires <code className="font-mono text-xs">GEMINI_API_KEY</code> on the server.
            </>
          )}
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

        {isLocal ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-end">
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
                className="folio-range w-full mt-2"
              />
            </div>

            <div>
              <label htmlFor="custom-local-id" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                {isVoiceStudio ? 'Custom profile ID' : 'Custom voice ID or blend'}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="custom-local-id"
                  type="text"
                  value={customVoiceId}
                  onChange={(e) => setCustomVoiceId(e.target.value)}
                  placeholder={isVoiceStudio ? 'e.g. demo0001' : 'e.g. af_heart+bf_emma'}
                  className="flex-1 min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
                />
                <button
                  type="button"
                  disabled={!customIdValid || (loadingVoice !== null && loadingVoice !== trimmedCustomId)}
                  onClick={() => void auditionVoice(trimmedCustomId)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                    playingVoice === trimmedCustomId
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'bg-[#0F766E] text-white hover:bg-[#0D655E]'
                  }`}
                >
                  {loadingVoice === trimmedCustomId ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : playingVoice === trimmedCustomId ? (
                    <Square className="w-3 h-3 fill-current" />
                  ) : (
                    <Play className="w-3 h-3 fill-current" />
                  )}
                  {playingVoice === trimmedCustomId ? 'Stop' : 'Preview'}
                </button>
                {isAdmin && onSetDefaultLocalVoice && (
                  <button
                    type="button"
                    disabled={!customIdValid || savingDefaultId === trimmedCustomId}
                    onClick={() => void handleSetDefault(trimmedCustomId)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {savingDefaultId === trimmedCustomId ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    Set default
                  </button>
                )}
              </div>
              {trimmedCustomId && !customIdValid && (
                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                  Use letters, numbers, underscores, dots, hyphens, or + (max 80 chars).
                </p>
              )}
            </div>
          </div>
        ) : (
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
        )}

        {error && (
          <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded-lg px-3 py-2">
            {error}
          </p>
        )}
      </div>

      {/* Main voice catalog */}
      {isVoiceStudio ? (
        <div className="space-y-8">
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Cloned &amp; designed profiles
              </h2>
              {voiceStudioProfiles.length > 0 && (
                <div className="relative flex-1 max-w-xs">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter profiles..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
                  />
                </div>
              )}
            </div>

            {voiceStudioProfiles.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center space-y-3">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  No saved VoiceStudio profiles yet
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Clone a voice from a short reference clip or design one with attributes right here—profiles are saved directly in your VoiceStudio server and ready for audiobook conversion.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setCloneOpen(true)}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0D655E] cursor-pointer"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    Clone voice
                  </button>
                  <button
                    type="button"
                    onClick={() => setDesignOpen(true)}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    Design voice
                  </button>
                </div>
              </div>
            ) : filteredVsProfiles.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  No profiles match your search.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {filteredVsProfiles.map((voice) => {
                  const isLoading = loadingVoice === voice.id;
                  const isPlaying = playingVoice === voice.id;
                  const isDefault = Boolean(localTtsVoice && voice.id === localTtsVoice);
                  const isSavingDefault = savingDefaultId === voice.id;
                  const isConfirmingDelete = confirmDeleteId === voice.id;
                  const isDeleting = deletingProfileId === voice.id;

                  return (
                    <div
                      key={voice.id}
                      className={`rounded-xl border bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3.5 transition-colors ${
                        isDefault
                          ? 'border-[#0F766E]/60 dark:border-teal-600/70'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                            isDefault
                              ? 'bg-[#0F766E] text-white'
                              : 'bg-teal-50 dark:bg-teal-950/50 text-[#0F766E] dark:text-teal-400'
                          }`}
                        >
                          {voice.profileKind === 'design' ? (
                            <Wand2 className="w-4 h-4" />
                          ) : (
                            <Mic className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {voice.name}
                            </h3>
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {voice.id}
                            </span>
                            {isDefault && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0F766E] dark:text-teal-400">
                                <Check className="w-3 h-3" />
                                Default
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {voice.profileKind === 'design' ? 'Voice design' : 'Voice clone'}
                            {voice.language ? ` · ${voice.language}` : ''}
                          </p>
                          {(voice.instruct || voice.tone) && (
                            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                              {voice.instruct || voice.tone}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                        <div>
                          {isConfirmingDelete ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => void handleDeleteVoiceStudioProfile(voice)}
                                className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                              >
                                {isDeleting ? 'Deleting…' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(voice.id)}
                              aria-label={`Delete ${voice.name}`}
                              className="p-1.5 rounded-lg text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          {isAdmin && onSetDefaultLocalVoice && !isDefault && (
                            <button
                              type="button"
                              disabled={isSavingDefault}
                              onClick={() => void handleSetDefault(voice.id)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              {isSavingDefault && <Loader2 className="w-3 h-3 animate-spin" />}
                              Set default
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void auditionVoice(voice.id, voice.sampleLine)}
                            disabled={loadingVoice !== null && !isLoading}
                            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                              isPlaying
                                ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                                : 'bg-[#0F766E] text-white hover:bg-[#0D655E]'
                            } disabled:opacity-50`}
                          >
                            {isLoading ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : isPlaying ? (
                              <Square className="w-3 h-3 fill-current" />
                            ) : (
                              <Play className="w-3 h-3 fill-current" />
                            )}
                            {isLoading ? 'Generating' : isPlaying ? 'Stop' : 'Preview'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {voiceStudioAliases.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Built-in aliases
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {voiceStudioAliases.map((voice) => {
                  const isLoading = loadingVoice === voice.id;
                  const isPlaying = playingVoice === voice.id;
                  const isDefault = Boolean(localTtsVoice && voice.id === localTtsVoice);
                  const isSavingDefault = savingDefaultId === voice.id;

                  return (
                    <div
                      key={voice.id}
                      className={`rounded-xl border bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3 ${
                        isDefault
                          ? 'border-[#0F766E]/60 dark:border-teal-600/70'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {voice.name}
                            </h3>
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {voice.id}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {voice.genderLabel}
                            {isDefault ? ' · Default' : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2">
                        {isAdmin && onSetDefaultLocalVoice && !isDefault && (
                          <button
                            type="button"
                            disabled={isSavingDefault}
                            onClick={() => void handleSetDefault(voice.id)}
                            className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            Set default
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void auditionVoice(voice.id, voice.sampleLine)}
                          disabled={loadingVoice !== null && !isLoading}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap ${
                            isPlaying
                              ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                              : 'bg-[#0F766E] text-white hover:bg-[#0D655E]'
                          } disabled:opacity-50`}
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
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      ) : isLocal ? (
        <section className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by name, ID, accent, or tone..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
                {(
                  [
                    ['all', 'All accents'],
                    ['american', 'American'],
                    ['british', 'British'],
                    ...(hasOtherAccent ? ([['other', 'Other']] as const) : []),
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setAccentFilter(id)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      accentFilter === id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
                {(
                  [
                    ['all', 'All'],
                    ['female', 'Female'],
                    ['male', 'Male'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setGenderFilter(id)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      genderFilter === id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {filteredLocalVoices.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center">
              <p className="text-sm text-slate-600 dark:text-slate-400">
                No voices match your current search or filter.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filteredLocalVoices.map((voice) => {
                const isLoading = loadingVoice === voice.id;
                const isPlaying = playingVoice === voice.id;
                const isDefault = Boolean(localTtsVoice && voice.id === localTtsVoice);
                const isSavingDefault = savingDefaultId === voice.id;

                return (
                  <div
                    key={voice.id}
                    className={`rounded-xl border bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3.5 transition-colors ${
                      isDefault
                        ? 'border-[#0F766E]/60 dark:border-teal-600/70'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start gap-3.5 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                          isDefault
                            ? 'bg-[#0F766E] text-white'
                            : 'bg-teal-50 dark:bg-teal-950/50 text-[#0F766E] dark:text-teal-400'
                        }`}
                      >
                        <Volume2 className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {voice.name}
                          </h3>
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {voice.id}
                          </span>
                          {isDefault && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0F766E] dark:text-teal-400">
                              <Check className="w-3 h-3" />
                              Default
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          {voice.genderLabel}
                          {voice.tone ? ` · ${voice.tone}` : ''}
                        </p>
                        {voice.bestFor && (
                          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 line-clamp-1">
                            Best for {voice.bestFor.toLowerCase()}.
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                      {isAdmin && onSetDefaultLocalVoice && !isDefault && (
                        <button
                          type="button"
                          disabled={isSavingDefault}
                          onClick={() => void handleSetDefault(voice.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          {isSavingDefault && <Loader2 className="w-3 h-3 animate-spin" />}
                          Set default
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void auditionVoice(voice.id, voice.sampleLine)}
                        disabled={loadingVoice !== null && !isLoading}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          isPlaying
                            ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                            : 'bg-[#0F766E] text-white hover:bg-[#0D655E]'
                        } disabled:opacity-50`}
                      >
                        {isLoading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : isPlaying ? (
                          <Square className="w-3 h-3 fill-current" />
                        ) : (
                          <Play className="w-3 h-3 fill-current" />
                        )}
                        {isLoading ? 'Generating' : isPlaying ? 'Stop' : 'Preview'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        /* Built-in Gemini voices list */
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
                    onClick={() => void auditionVoice(voice.id, voice.sampleLine)}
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
      )}

      {/* Custom clones & uploaded voice models */}
      {customVoices.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {isLocal ? 'Uploaded model files' : 'Custom voices & uploaded models'}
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
                      onClick={() => void auditionVoice(voice.id, voice.sampleLine)}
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

      {/* Clone Voice Modal (VoiceStudio OR Gemini) */}
      {cloneOpen && (!isLocal || isVoiceStudio) && (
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
                  {isVoiceStudio ? 'Clone voice in VoiceStudio' : 'Clone a voice from audio'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {isVoiceStudio
                    ? 'Saves a zero-shot clone profile directly to your VoiceStudio server'
                    : 'Analyzes your reference clip to build a matching narrator persona'}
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

            <form onSubmit={handleCloneSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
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
                  Reference audio sample ({isVoiceStudio ? '5–15s clear speech recommended' : '10–30s clear speech recommended'})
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

              {isVoiceStudio && (
                <>
                  <div>
                    <label htmlFor="clone-ref-text" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Reference transcript (optional, improves clone accuracy)
                    </label>
                    <textarea
                      id="clone-ref-text"
                      rows={2}
                      value={cloneRefText}
                      onChange={(e) => setCloneRefText(e.target.value)}
                      placeholder="Exact words spoken in the reference clip"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 resize-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="clone-language" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Language
                    </label>
                    <select
                      id="clone-language"
                      value={cloneLanguage}
                      onChange={(e) => setCloneLanguage(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                    >
                      {LANGUAGE_OPTIONS.map((lang) => (
                        <option key={lang} value={lang}>
                          {lang}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              <div>
                <label htmlFor="clone-directive" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {isVoiceStudio ? 'Style instructions (optional)' : 'Optional vocal direction override'}
                </label>
                <input
                  id="clone-directive"
                  type="text"
                  value={cloneStyleHint}
                  onChange={(e) => setCloneStyleHint(e.target.value)}
                  placeholder={isVoiceStudio ? 'e.g. Warm, measured audiobook delivery' : 'Leave blank to auto-detect from audio sample'}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
              </div>

              {!isVoiceStudio && (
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
              )}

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
                  {cloneSubmitting
                    ? 'Saving profile'
                    : isVoiceStudio
                      ? 'Save to VoiceStudio'
                      : 'Create voice clone'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* VoiceStudio Design Voice Modal */}
      {designOpen && isVoiceStudio && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="design-modal-title"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 id="design-modal-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  Design a voice in VoiceStudio
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Synthesizes a deterministic reference identity from your chosen attributes
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDesignOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close design dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleDesignSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              <div>
                <label htmlFor="design-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Profile name
                </label>
                <input
                  id="design-name"
                  type="text"
                  required
                  value={designName}
                  onChange={(e) => setDesignName(e.target.value)}
                  placeholder="e.g. Sydney Fiction Narrator"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                {Object.entries(DESIGN_OPTIONS).map(([category, options]) => (
                  <div key={category}>
                    <label
                      htmlFor={`design-${category}`}
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1 capitalize"
                    >
                      {category}
                    </label>
                    <select
                      id={`design-${category}`}
                      value={designStates[category] || ''}
                      onChange={(e) =>
                        setDesignStates((prev) => ({ ...prev, [category]: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-sm text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Any</option>
                      {options.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="design-language" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Language
                  </label>
                  <select
                    id="design-language"
                    value={designLanguage}
                    onChange={(e) => setDesignLanguage(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {LANGUAGE_OPTIONS.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="design-seed" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Seed
                  </label>
                  <input
                    id="design-seed"
                    type="number"
                    value={designSeed}
                    onChange={(e) => setDesignSeed(e.target.value)}
                    placeholder="42"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 font-mono text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="design-instruct" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Extra voice instructions (optional)
                </label>
                <input
                  id="design-instruct"
                  type="text"
                  value={designInstruct}
                  onChange={(e) => setDesignInstruct(e.target.value)}
                  placeholder="e.g. Well-educated, velvet timbre, unhurried cadence"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setDesignOpen(false)}
                  className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!designName.trim() || designSubmitting}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D655E] disabled:opacity-50 cursor-pointer"
                >
                  {designSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {designSubmitting ? 'Generating identity' : 'Create designed voice'}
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
