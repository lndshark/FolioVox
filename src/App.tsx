import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Library,
  ListMusic,
  Mic,
  Container,
  Settings,
  Upload,
  Search,
  Moon,
  Sun,
  Play,
  BookOpen,
  Check,
  WifiOff,
  Menu,
  X,
  ListPlus,
  Loader2,
  LogOut,
} from 'lucide-react';
import type {
  AuthStatusResponse,
  AuthUser,
  Book,
  Chapter,
  LibrarySnapshot,
  LocalServerKind,
  LocalTtsEngineInfo,
  QueueState,
  StylePreset,
  TtsProvider,
  VoiceOption,
  VoicesResponse,
} from './types.ts';
import { BookCover } from './components/BookCover.tsx';
import { BookDetailView } from './components/BookDetailView.tsx';
import { LoginScreen } from './components/LoginScreen.tsx';
import { PlayerBar } from './components/PlayerBar.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { QueueView } from './components/QueueView.tsx';
import { SelfHostView } from './components/SelfHostView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { UploadModal } from './components/UploadModal.tsx';
import { VoicesView } from './components/VoicesView.tsx';
import { useOnlineStatus } from './hooks/useOnlineStatus.ts';
import { apiFetch, setAuthToken, setUnauthorizedHandler } from './lib/api.ts';
import {
  audioKey,
  cacheBooksMetadata,
  clearAllOfflineAudio,
  getCachedBooksMetadata,
  getOfflineChapter,
  getPlaybackProgress,
  listOfflineIndex,
  removeOfflineBook,
  removeOfflineChapter,
  saveOfflineChapter,
  savePlaybackProgress,
} from './lib/offlineStore.ts';
import { formatBytes, formatReadableDuration } from './lib/format.ts';
import {
  STREAM_SAMPLE_RATE,
  float32ToWavBlob,
  pcm16ChunksToWavBlob,
  pcm16ToFloat32,
  pitchShiftMonoAudioBuffer,
} from './lib/wav.ts';

type NavTab = 'library' | 'queue' | 'voices' | 'settings' | 'self-host';
type LibraryFilter = 'all' | 'ready' | 'offline';

const HERO_DESK_IMAGE = '/src/assets/images/studio_empty_desk_1798337620745.jpg';

const DEFAULT_VOICES: VoiceOption[] = [
  {
    id: 'Kore',
    name: 'Kore',
    genderLabel: 'Warm alto',
    tone: 'Composed, clear, intimate',
    bestFor: 'Literary fiction & memoirs',
    sampleLine: 'Every morning brought a quiet invitation to see the familiar harbor in new light.',
    kind: 'builtin',
  },
  {
    id: 'Charon',
    name: 'Charon',
    genderLabel: 'Deep baritone',
    tone: 'Grounded, resonant, measured',
    bestFor: 'History, classics & essays',
    sampleLine: 'The archives lay silent beneath the lantern while the century turned outside the window.',
    kind: 'builtin',
  },
  {
    id: 'Zephyr',
    name: 'Zephyr',
    genderLabel: 'Airy soprano',
    tone: 'Bright, agile, articulate',
    bestFor: 'Contemporary fiction & guides',
    sampleLine: 'Follow the trail past the stone bridge and listen for the shifting tide along the cove.',
    kind: 'builtin',
  },
  {
    id: 'Puck',
    name: 'Puck',
    genderLabel: 'Lively tenor',
    tone: 'Engaged, expressive, nimble',
    bestFor: 'Adventure & dialogue-rich books',
    sampleLine: 'Nobody expected the compass needle to spin three full turns before settling due north.',
    kind: 'builtin',
  },
  {
    id: 'Fenrir',
    name: 'Fenrir',
    genderLabel: 'Rich bass-baritone',
    tone: 'Steady, dramatic, commanding',
    bestFor: 'Thrillers, science fiction & epics',
    sampleLine: 'Far beyond the glass observatory, a thin band of silver traced the edge of the ridge.',
    kind: 'builtin',
  },
  {
    id: 'Talia',
    name: 'Talia',
    genderLabel: 'Early-20s Australian',
    tone: 'Alluring, velvety, articulate',
    bestFor: 'Romance, contemporary fiction & essays',
    sampleLine: 'The harbour lights were just turning silver across the water as I settled in and opened the first chapter.',
    kind: 'builtin',
    baseVoice: 'Zephyr',
    language: 'en-AU',
  },
];

const DEFAULT_STYLES: StylePreset[] = [
  { id: 'natural', label: 'Natural Narrator', description: 'Balanced studio pacing for everyday listening', directive: '' },
  { id: 'calm', label: 'Calm Evening', description: 'Unhurried, soothing delivery for bedtime listening', directive: '' },
  { id: 'expressive', label: 'Expressive Storyteller', description: 'Dynamic inflection suited for novels and scenes', directive: '' },
  { id: 'documentary', label: 'Crisp Documentary', description: 'Clear, authoritative tone for non-fiction', directive: '' },
];

export default function App() {
  const isOnline = useOnlineStatus();

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('foliovox_theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('foliovox_theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage restrictions
    }
  }, [darkMode]);

  // Auth state (session Bearer token kept strictly in JS memory)
  const [authChecking, setAuthChecking] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [envAdminEnabled, setEnvAdminEnabled] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);

  const handleLogout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network failure on logout
    }
    setAuthToken(null);
    setCurrentUser(null);
    setSelectedBookId(null);
    setActiveTab('library');
    // Re-check setup status
    try {
      const res = await fetch('/api/auth/status');
      if (res.ok) {
        const st = (await res.json()) as AuthStatusResponse;
        setNeedsSetup(st.needsSetup);
        setEnvAdminEnabled(st.envAdminEnabled);
      }
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthToken(null);
      setCurrentUser(null);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const checkAuth = async () => {
      try {
        const res = await fetch('/api/auth/status');
        if (res.ok && !cancelled) {
          const st = (await res.json()) as AuthStatusResponse;
          setNeedsSetup(st.needsSetup);
          setEnvAdminEnabled(st.envAdminEnabled);
          if (st.authenticated && st.user) {
            setCurrentUser(st.user);
          }
        }
      } catch {
        // Offline fallback: allow viewing cached offline vault if user was offline
      } finally {
        if (!cancelled) setAuthChecking(false);
      }
    };
    void checkAuth();
    return () => {
      cancelled = true;
    };
  }, []);

  const [activeTab, setActiveTab] = useState<NavTab>('library');
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);

  const [books, setBooks] = useState<Book[]>([]);
  const [queue, setQueue] = useState<QueueState>({ paused: false, jobs: [] });
  const [voices, setVoices] = useState<VoiceOption[]>(DEFAULT_VOICES);
  const [styles, setStyles] = useState<StylePreset[]>(DEFAULT_STYLES);
  const [apiConfigured, setApiConfigured] = useState(true);
  const [audiobookshelfConfigured, setAudiobookshelfConfigured] = useState(false);
  const [ttsProvider, setTtsProvider] = useState<TtsProvider>('gemini');
  const [localTtsModel, setLocalTtsModel] = useState<string>('');
  const [localTtsUrl, setLocalTtsUrl] = useState<string>('');
  const [localTtsVoice, setLocalTtsVoice] = useState<string>('');
  const [localVoicesSource, setLocalVoicesSource] = useState<'live' | 'catalog' | undefined>(undefined);
  const [localServerKind, setLocalServerKind] = useState<LocalServerKind | undefined>(undefined);
  const [localEngines, setLocalEngines] = useState<LocalTtsEngineInfo[] | undefined>(undefined);
  const [loadingLibrary, setLoadingLibrary] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>('all');
  const [batchSelectedIds, setBatchSelectedIds] = useState<Set<string>>(new Set());
  const [loadingSample, setLoadingSample] = useState<'voyage' | 'essay' | null>(null);

  const [toast, setToast] = useState<{ type: 'info' | 'error'; message: string } | null>(null);
  const showToast = useCallback((message: string, type: 'info' | 'error' = 'info') => {
    setToast({ message, type });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  // Offline vault index
  const [offlineKeys, setOfflineKeys] = useState<Set<string>>(new Set());
  const [offlineTotalBytes, setOfflineTotalBytes] = useState(0);
  const [savingOfflineKey, setSavingOfflineKey] = useState<string | null>(null);

  const refreshOfflineIndex = useCallback(async () => {
    const idx = await listOfflineIndex();
    setOfflineKeys(idx.keys);
    setOfflineTotalBytes(idx.totalBytes);
  }, []);

  useEffect(() => {
    void refreshOfflineIndex();
  }, [refreshOfflineIndex]);

  const applySnapshot = useCallback((snap: LibrarySnapshot) => {
    setBooks(snap.books || []);
    setQueue(snap.queue || { paused: false, jobs: [] });
    setApiConfigured(snap.apiConfigured ?? true);
    setAudiobookshelfConfigured(Boolean(snap.audiobookshelfConfigured));
    setLoadingLibrary(false);
    void cacheBooksMetadata(snap.books || []);
  }, []);

  const refreshLibrary = useCallback(async () => {
    try {
      const res = await apiFetch('/api/library');
      if (res.ok) {
        applySnapshot((await res.json()) as LibrarySnapshot);
      }
    } catch {
      // Keep current state when offline or transient failure occurs
    }
  }, [applySnapshot]);

  const applyVoicesResponse = useCallback((vData: VoicesResponse) => {
    if (Array.isArray(vData.voices)) setVoices(vData.voices);
    if (Array.isArray(vData.styles)) setStyles(vData.styles);
    if (typeof vData.apiConfigured === 'boolean') setApiConfigured(vData.apiConfigured);
    setTtsProvider(vData.ttsProvider === 'local' ? 'local' : 'gemini');
    setLocalTtsModel(vData.localTtsModel || '');
    setLocalTtsUrl(vData.localTtsUrl || '');
    setLocalTtsVoice(vData.localTtsVoice || '');
    setLocalVoicesSource(vData.localVoicesSource);
    setLocalServerKind(vData.localServerKind);
    setLocalEngines(vData.localEngines);
  }, []);

  const refreshVoices = useCallback(
    async (force = false) => {
      const res = await apiFetch(force ? '/api/voices?refresh=1' : '/api/voices');
      if (!res.ok) throw new Error('Failed to load voices.');
      applyVoicesResponse((await res.json()) as VoicesResponse);
    },
    [applyVoicesResponse],
  );

  const handleSetDefaultLocalVoice = useCallback(
    async (voiceId: string) => {
      try {
        const res = await apiFetch('/api/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ localTtsVoice: voiceId }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showToast(data.error || 'Could not update default local voice.', 'error');
          return;
        }
        setLocalTtsVoice(voiceId);
        await refreshVoices(false).catch(() => undefined);
        showToast(`Default local voice set to ${voiceId}.`);
      } catch {
        showToast('Network error while saving default voice.', 'error');
      }
    },
    [refreshVoices, showToast],
  );

  // Load library & voices once signed in + authenticated fetch-based SSE stream with reconnect
  useEffect(() => {
    if (!currentUser) return;
    let cancelled = false;
    let reconnectTimer: number | null = null;
    const sseAbort = new AbortController();

    const loadInitial = async () => {
      setLoadingLibrary(true);
      try {
        const [libRes, voiceRes] = await Promise.all([
          apiFetch('/api/library'),
          apiFetch('/api/voices'),
        ]);
        if (!cancelled && libRes.ok) {
          applySnapshot((await libRes.json()) as LibrarySnapshot);
        }
        if (!cancelled && voiceRes.ok) {
          applyVoicesResponse((await voiceRes.json()) as VoicesResponse);
        }
      } catch {
        const cached = await getCachedBooksMetadata();
        if (!cancelled) {
          setBooks(cached);
          setLoadingLibrary(false);
        }
      }
    };

    const connectSSE = async () => {
      if (!isOnline || cancelled) return;
      try {
        const res = await apiFetch('/api/events', { signal: sseAbort.signal });
        if (!res.ok || !res.body) {
          if (!cancelled && isOnline) {
            reconnectTimer = window.setTimeout(() => void connectSSE(), 3000);
          }
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';
          for (const frame of frames) {
            const dataLine = frame
              .split('\n')
              .find((l) => l.startsWith('data: '));
            if (dataLine) {
              try {
                applySnapshot(JSON.parse(dataLine.slice(6)) as LibrarySnapshot);
              } catch {
                // Ignore malformed frame
              }
            }
          }
        }
      } catch {
        // Stream closed on unmount/logout/offline or transient drop
      }
      if (!cancelled && isOnline && !sseAbort.signal.aborted) {
        reconnectTimer = window.setTimeout(() => void connectSSE(), 2000);
      }
    };

    void loadInitial();
    void connectSSE();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      sseAbort.abort();
    };
  }, [currentUser, isOnline, applySnapshot]);

  // ---- Audio Player Engine ----
  const [playerBookId, setPlayerBookId] = useState<string | null>(null);
  const [playerChapterIndex, setPlayerChapterIndex] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isStreamingLive, setIsStreamingLive] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0);
  const [playbackPitch, setPlaybackPitch] = useState(0);
  const [volume, setVolume] = useState(0.95);
  const [muted, setMuted] = useState(false);
  const [pitchProcessing, setPitchProcessing] = useState(false);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const currentBlobUrlRef = useRef<string | null>(null);
  const rawAudioBlobRef = useRef<Blob | null>(null);
  const rawAudioKeyRef = useRef<string | null>(null);
  const pitchCacheRef = useRef<Map<string, Blob>>(new Map());
  const streamAbortRef = useRef<AbortController | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const streamTimerRef = useRef<number | null>(null);
  const streamStartedAtRef = useRef<number>(0);

  const playerBook = useMemo(
    () => books.find((b) => b.id === playerBookId) || null,
    [books, playerBookId],
  );
  const playerChapter = useMemo(
    () => (playerBook && playerChapterIndex !== null ? playerBook.chapters[playerChapterIndex] || null : null),
    [playerBook, playerChapterIndex],
  );

  const voiceNameMap = useMemo(() => {
    const map = new Map<string, string>();
    voices.forEach((v) => map.set(v.id, v.name));
    return map;
  }, [voices]);

  const stopLiveStream = useCallback(() => {
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    if (streamTimerRef.current !== null) {
      window.clearInterval(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close().catch(() => {});
    }
    audioCtxRef.current = null;
    gainNodeRef.current = null;
    setIsStreamingLive(false);
  }, []);

  const stopAllPlayback = useCallback(() => {
    stopLiveStream();
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.src = '';
    }
    if (currentBlobUrlRef.current) {
      URL.revokeObjectURL(currentBlobUrlRef.current);
      currentBlobUrlRef.current = null;
    }
    setIsPlaying(false);
    setIsBuffering(false);
  }, [stopLiveStream]);

  useEffect(() => {
    const effective = muted ? 0 : volume;
    if (audioElRef.current) audioElRef.current.volume = effective;
    if (gainNodeRef.current) gainNodeRef.current.gain.value = effective;
  }, [volume, muted]);

  useEffect(() => {
    const el = audioElRef.current;
    if (el) {
      el.playbackRate = playbackSpeed;
      (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
    }
  }, [playbackSpeed]);

  const lastAppliedPitchRef = useRef<number>(0);
  useEffect(() => {
    if (isStreamingLive || !audioElRef.current || !rawAudioBlobRef.current || !rawAudioKeyRef.current) {
      return;
    }
    if (lastAppliedPitchRef.current === playbackPitch) return;

    let cancelled = false;
    const applyPitch = async () => {
      const el = audioElRef.current!;
      const savedTime = el.currentTime;
      const wasPlaying = !el.paused;

      if (playbackPitch === 0) {
        const nextUrl = URL.createObjectURL(rawAudioBlobRef.current!);
        if (currentBlobUrlRef.current) URL.revokeObjectURL(currentBlobUrlRef.current);
        currentBlobUrlRef.current = nextUrl;
        el.src = nextUrl;
        el.playbackRate = playbackSpeed;
        (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
        el.currentTime = savedTime;
        lastAppliedPitchRef.current = 0;
        if (wasPlaying) void el.play().catch(() => {});
        return;
      }

      const cacheKey = `${rawAudioKeyRef.current}:p${playbackPitch}`;
      setPitchProcessing(true);
      try {
        let shiftedBlob = pitchCacheRef.current.get(cacheKey);
        if (!shiftedBlob) {
          const arrayBuf = await rawAudioBlobRef.current!.arrayBuffer();
          const tmpCtx = new AudioContext();
          const decoded = await tmpCtx.decodeAudioData(arrayBuf.slice(0));
          await tmpCtx.close();
          const shiftedSamples = pitchShiftMonoAudioBuffer(decoded, playbackPitch);
          shiftedBlob = float32ToWavBlob(shiftedSamples, decoded.sampleRate);
          pitchCacheRef.current.set(cacheKey, shiftedBlob);
        }
        if (cancelled) return;
        const nextUrl = URL.createObjectURL(shiftedBlob);
        if (currentBlobUrlRef.current) URL.revokeObjectURL(currentBlobUrlRef.current);
        currentBlobUrlRef.current = nextUrl;
        el.src = nextUrl;
        el.playbackRate = playbackSpeed;
        (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
        el.currentTime = savedTime;
        lastAppliedPitchRef.current = playbackPitch;
        if (wasPlaying) void el.play().catch(() => {});
      } catch {
        if (!cancelled) showToast('Could not apply pitch shift to this audio.', 'error');
      } finally {
        if (!cancelled) setPitchProcessing(false);
      }
    };

    const timeout = window.setTimeout(() => void applyPitch(), 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [playbackPitch, playbackSpeed, isStreamingLive, showToast]);

  useEffect(() => {
    if (!playerBookId || playerChapterIndex === null || !isPlaying || isStreamingLive) return;
    const id = window.setInterval(() => {
      const pos = audioElRef.current?.currentTime ?? 0;
      if (pos > 1) {
        void savePlaybackProgress(playerBookId, playerChapterIndex, pos);
      }
    }, 5000);
    return () => window.clearInterval(id);
  }, [playerBookId, playerChapterIndex, isPlaying, isStreamingLive]);

  const playSavedChapter = useCallback(
    async (book: Book, chapter: Chapter) => {
      const key = audioKey(book.id, chapter.index);

      if (playerBookId === book.id && playerChapterIndex === chapter.index && !isStreamingLive && audioElRef.current?.src) {
        if (audioElRef.current.paused) {
          await audioElRef.current.play().catch(() => {});
          setIsPlaying(true);
        } else {
          audioElRef.current.pause();
          setIsPlaying(false);
        }
        return;
      }

      stopAllPlayback();
      setPlayerBookId(book.id);
      setPlayerChapterIndex(chapter.index);
      setIsBuffering(true);
      setCurrentTime(0);
      setDuration(chapter.durationSeconds || chapter.estimatedSeconds);

      try {
        let blob: Blob | null = null;
        const offlineRec = await getOfflineChapter(book.id, chapter.index);
        if (offlineRec?.blob) {
          blob = offlineRec.blob;
        } else if (isOnline) {
          const res = await apiFetch(`/api/books/${book.id}/chapters/${chapter.index}/audio`);
          if (!res.ok) throw new Error('Generated audio could not be loaded.');
          blob = await res.blob();
        } else {
          throw new Error('This chapter is not saved for offline playback yet.');
        }

        rawAudioBlobRef.current = blob;
        rawAudioKeyRef.current = key;
        lastAppliedPitchRef.current = 0;

        let blobToPlay = blob;
        if (playbackPitch !== 0) {
          const cacheKey = `${key}:p${playbackPitch}`;
          let shifted = pitchCacheRef.current.get(cacheKey);
          if (!shifted) {
            setPitchProcessing(true);
            const arr = await blob.arrayBuffer();
            const tmpCtx = new AudioContext();
            const decoded = await tmpCtx.decodeAudioData(arr.slice(0));
            await tmpCtx.close();
            shifted = float32ToWavBlob(pitchShiftMonoAudioBuffer(decoded, playbackPitch), decoded.sampleRate);
            pitchCacheRef.current.set(cacheKey, shifted);
            setPitchProcessing(false);
          }
          blobToPlay = shifted;
          lastAppliedPitchRef.current = playbackPitch;
        }

        const url = URL.createObjectURL(blobToPlay);
        currentBlobUrlRef.current = url;

        const el = audioElRef.current;
        if (!el) return;
        el.src = url;
        el.playbackRate = playbackSpeed;
        (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
        el.volume = muted ? 0 : volume;

        const savedProgress = await getPlaybackProgress(book.id);
        if (
          savedProgress &&
          savedProgress.chapterIndex === chapter.index &&
          savedProgress.positionSeconds > 5 &&
          savedProgress.positionSeconds < (chapter.durationSeconds || Infinity) - 8
        ) {
          el.currentTime = savedProgress.positionSeconds;
        }

        await el.play();
        setIsPlaying(true);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to play chapter.', 'error');
        setIsPlaying(false);
      } finally {
        setIsBuffering(false);
        setPitchProcessing(false);
      }
    },
    [
      isOnline,
      isStreamingLive,
      muted,
      playbackPitch,
      playbackSpeed,
      playerBookId,
      playerChapterIndex,
      showToast,
      stopAllPlayback,
      volume,
    ],
  );

  const streamChapterLive = useCallback(
    async (book: Book, chapter: Chapter) => {
      if (!isOnline) {
        showToast('Connect to the internet to stream new chapters live.', 'error');
        return;
      }

      stopAllPlayback();
      setPlayerBookId(book.id);
      setPlayerChapterIndex(chapter.index);
      setIsStreamingLive(true);
      setIsBuffering(true);
      setCurrentTime(0);
      setDuration(chapter.estimatedSeconds);

      const abort = new AbortController();
      streamAbortRef.current = abort;

      try {
        const res = await apiFetch(`/api/books/${book.id}/chapters/${chapter.index}/stream`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            voice: book.voice,
            style: book.style,
            speed: book.speed,
            pitch: book.pitch,
          }),
          signal: abort.signal,
        });

        if (!res.ok || !res.body) {
          const errData = await res.json().catch(() => ({ error: 'Live synthesis stream failed.' }));
          throw new Error(errData.error || 'Live synthesis stream failed.');
        }

        const ctx = new AudioContext({ sampleRate: STREAM_SAMPLE_RATE });
        const gain = ctx.createGain();
        gain.gain.value = muted ? 0 : volume;
        gain.connect(ctx.destination);
        audioCtxRef.current = ctx;
        gainNodeRef.current = gain;

        let nextPlayTime = ctx.currentTime + 0.12;
        streamStartedAtRef.current = ctx.currentTime;
        const collectedChunks: Uint8Array<ArrayBuffer>[] = [];
        let leftover = new Uint8Array(0);
        let firstChunkPlayed = false;

        streamTimerRef.current = window.setInterval(() => {
          if (audioCtxRef.current) {
            setCurrentTime(Math.max(0, audioCtxRef.current.currentTime - streamStartedAtRef.current));
          }
        }, 250);

        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done || abort.signal.aborted) break;
          if (!value || value.byteLength === 0) continue;

          const merged = new Uint8Array(leftover.byteLength + value.byteLength);
          merged.set(leftover, 0);
          merged.set(value, leftover.byteLength);
          const evenLen = merged.byteLength - (merged.byteLength % 2);
          const usable = merged.subarray(0, evenLen);
          leftover = merged.slice(evenLen);

          if (usable.byteLength === 0) continue;
          collectedChunks.push(usable.slice());

          const samples = pcm16ToFloat32(usable);
          const audioBuffer = ctx.createBuffer(1, samples.length, STREAM_SAMPLE_RATE);
          audioBuffer.copyToChannel(samples, 0);

          const src = ctx.createBufferSource();
          src.buffer = audioBuffer;
          src.playbackRate.value = playbackSpeed;
          src.detune.value = playbackPitch * 100;
          src.connect(gain);

          const startAt = Math.max(ctx.currentTime + 0.02, nextPlayTime);
          src.start(startAt);
          nextPlayTime = startAt + audioBuffer.duration / playbackSpeed;

          if (!firstChunkPlayed) {
            firstChunkPlayed = true;
            setIsBuffering(false);
            setIsPlaying(true);
            streamStartedAtRef.current = startAt;
          }
        }

        if (!abort.signal.aborted && collectedChunks.length > 0) {
          const fallbackWavBlob = pcm16ChunksToWavBlob(collectedChunks, STREAM_SAMPLE_RATE);
          let totalBytes = 0;
          for (const c of collectedChunks) totalBytes += c.byteLength;
          const totalSec = totalBytes / (STREAM_SAMPLE_RATE * 2);
          setDuration(totalSec);

          void (async () => {
            await refreshLibrary();
            let blobToCache: Blob = fallbackWavBlob;
            try {
              const m4bRes = await apiFetch(`/api/books/${book.id}/chapters/${chapter.index}/audio`);
              if (m4bRes.ok) {
                blobToCache = await m4bRes.blob();
              }
            } catch {
              // Keep immediate local fallback blob if fetch fails
            }
            await saveOfflineChapter(book.id, chapter.index, blobToCache, totalSec);
            await refreshOfflineIndex();
          })();

          const remainingMs = Math.max(0, (nextPlayTime - ctx.currentTime) * 1000);
          await new Promise((resolve) => window.setTimeout(resolve, Math.min(remainingMs, 120000)));
        }

        if (!abort.signal.aborted) {
          stopLiveStream();
          setIsPlaying(false);
          setIsBuffering(false);
          showToast(`Finished streaming "${chapter.title}" — saved as M4B for offline playback.`);
        }
      } catch (err) {
        if (!abort.signal.aborted) {
          stopLiveStream();
          setIsPlaying(false);
          setIsBuffering(false);
          showToast(err instanceof Error ? err.message : 'Unable to stream chapter.', 'error');
        }
      }
    },
    [isOnline, muted, playbackPitch, playbackSpeed, refreshLibrary, refreshOfflineIndex, showToast, stopAllPlayback, stopLiveStream, volume],
  );

  const handleTogglePlay = useCallback(() => {
    if (isStreamingLive) {
      stopLiveStream();
      setIsPlaying(false);
      return;
    }
    const el = audioElRef.current;
    if (!el || !el.src) {
      if (playerBook && playerChapter) {
        if (playerChapter.status === 'ready' || offlineKeys.has(audioKey(playerBook.id, playerChapter.index))) {
          void playSavedChapter(playerBook, playerChapter);
        } else {
          void streamChapterLive(playerBook, playerChapter);
        }
      }
      return;
    }
    if (el.paused) {
      void el.play().catch(() => {});
      setIsPlaying(true);
    } else {
      el.pause();
      setIsPlaying(false);
    }
  }, [isStreamingLive, offlineKeys, playSavedChapter, playerBook, playerChapter, stopLiveStream, streamChapterLive]);

  const handleSeek = useCallback((time: number) => {
    if (audioElRef.current && !isStreamingLive) {
      audioElRef.current.currentTime = time;
      setCurrentTime(time);
    }
  }, [isStreamingLive]);

  const handleSkipRelative = useCallback((delta: number) => {
    if (audioElRef.current && !isStreamingLive) {
      const target = Math.max(0, Math.min(duration || 0, audioElRef.current.currentTime + delta));
      audioElRef.current.currentTime = target;
      setCurrentTime(target);
    }
  }, [duration, isStreamingLive]);

  const navigateChapter = useCallback(
    (direction: -1 | 1) => {
      if (!playerBook || playerChapterIndex === null) return;
      const nextChapter = playerBook.chapters[playerChapterIndex + direction];
      if (!nextChapter) return;
      if (nextChapter.status === 'ready' || offlineKeys.has(audioKey(playerBook.id, nextChapter.index))) {
        void playSavedChapter(playerBook, nextChapter);
      } else {
        void streamChapterLive(playerBook, nextChapter);
      }
    },
    [offlineKeys, playSavedChapter, playerBook, playerChapterIndex, streamChapterLive],
  );

  const toggleOfflineChapter = useCallback(
    async (book: Book, chapter: Chapter) => {
      const key = audioKey(book.id, chapter.index);
      if (offlineKeys.has(key)) {
        await removeOfflineChapter(book.id, chapter.index);
        await refreshOfflineIndex();
        showToast(`Removed offline copy of "${chapter.title}".`);
        return;
      }

      setSavingOfflineKey(key);
      try {
        const res = await apiFetch(`/api/books/${book.id}/chapters/${chapter.index}/audio`);
        if (!res.ok) throw new Error('Audio not available to cache offline.');
        const blob = await res.blob();
        await saveOfflineChapter(book.id, chapter.index, blob, chapter.durationSeconds || chapter.estimatedSeconds);
        await refreshOfflineIndex();
        showToast(`Saved "${chapter.title}" for offline playback.`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to save chapter offline.', 'error');
      } finally {
        setSavingOfflineKey(null);
      }
    },
    [offlineKeys, refreshOfflineIndex, showToast],
  );

  const saveBookOffline = useCallback(
    async (book: Book) => {
      const ready = book.chapters.filter((c) => c.status === 'ready');
      if (ready.length === 0) return;
      let saved = 0;
      for (const ch of ready) {
        const key = audioKey(book.id, ch.index);
        if (offlineKeys.has(key)) continue;
        setSavingOfflineKey(key);
        try {
          const res = await apiFetch(`/api/books/${book.id}/chapters/${ch.index}/audio`);
          if (res.ok) {
            const blob = await res.blob();
            await saveOfflineChapter(book.id, ch.index, blob, ch.durationSeconds || ch.estimatedSeconds);
            saved++;
          }
        } catch {
          // Skip chapter if fetch fails
        }
      }
      setSavingOfflineKey(null);
      await refreshOfflineIndex();
      showToast(saved > 0 ? `Saved ${saved} chapters for offline listening.` : 'All ready chapters are already saved offline.');
    },
    [offlineKeys, refreshOfflineIndex, showToast],
  );

  const handleLoadSample = async (variant: 'voyage' | 'essay') => {
    setLoadingSample(variant);
    try {
      const res = await apiFetch('/api/books/sample', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ variant }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not create sample book.');
      if (data.book) {
        const added = data.book as Book;
        setBooks((prev) => {
          const next = [added, ...prev.filter((b) => b.id !== added.id)];
          void cacheBooksMetadata(next);
          return next;
        });
      }
      void refreshLibrary();
      showToast(`Added "${data.book.title}" to your library.`);
      setSelectedBookId(data.book.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not load sample EPUB.', 'error');
    } finally {
      setLoadingSample(null);
    }
  };

  const handleUpdateBookSettings = async (
    bookId: string,
    patch: Partial<Pick<Book, 'voice' | 'style' | 'speed' | 'pitch'>>,
  ) => {
    setBooks((prev) => prev.map((b) => (b.id === bookId ? { ...b, ...patch } : b)));
    try {
      await apiFetch(`/api/books/${bookId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
    } catch {
      showToast('Could not save settings while offline.', 'error');
    }
  };

  const handleConvertBook = async (book: Book, onlyPending: boolean) => {
    try {
      const res = await apiFetch(`/api/books/${book.id}/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voice: book.voice,
          style: book.style,
          speed: book.speed,
          pitch: book.pitch,
          onlyPending,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not queue chapters.');
      showToast(`Queued ${data.enqueued} chapter${data.enqueued === 1 ? '' : 's'} for conversion.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Conversion queue failed.', 'error');
    }
  };

  const handleConvertChapter = async (book: Book, chapterIndex: number) => {
    try {
      const res = await apiFetch(`/api/books/${book.id}/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voice: book.voice,
          style: book.style,
          speed: book.speed,
          pitch: book.pitch,
          chapterIndices: [chapterIndex],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not queue chapter.');
      showToast('Chapter added to conversion queue.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to queue chapter.', 'error');
    }
  };

  const handleBatchConvertSelected = async () => {
    const ids = Array.from(batchSelectedIds);
    if (ids.length === 0) return;
    try {
      const res = await apiFetch('/api/jobs/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookIds: ids }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Batch conversion failed.');
      showToast(`Queued ${data.enqueued} chapters across ${ids.length} book${ids.length === 1 ? '' : 's'}.`);
      setBatchSelectedIds(new Set());
      setActiveTab('queue');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to start batch conversion.', 'error');
    }
  };

  const handleDeleteBook = async (book: Book) => {
    try {
      const res = await apiFetch(`/api/books/${book.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Could not delete book.');
      setBooks((prev) => {
        const next = prev.filter((b) => b.id !== book.id);
        void cacheBooksMetadata(next);
        return next;
      });
      setQueue((prev) => ({
        ...prev,
        jobs: prev.jobs.filter((j) => j.bookId !== book.id),
      }));
      setBatchSelectedIds((prev) => {
        if (!prev.has(book.id)) return prev;
        const next = new Set(prev);
        next.delete(book.id);
        return next;
      });
      await removeOfflineBook(book.id);
      await refreshOfflineIndex();
      if (playerBookId === book.id) {
        stopAllPlayback();
        setPlayerBookId(null);
        setPlayerChapterIndex(null);
      }
      setSelectedBookId(null);
      void refreshLibrary();
      showToast(`Deleted "${book.title}".`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed.', 'error');
    }
  };

  const handleSendToAudiobookshelf = async (book: Book) => {
    try {
      const res = await apiFetch(`/api/books/${book.id}/audiobookshelf`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to upload audiobook to Audiobookshelf.');
      }
      void refreshLibrary();
      showToast(
        data.scanned
          ? `Uploaded "${book.title}" to Audiobookshelf and triggered a library scan.`
          : `Uploaded "${book.title}" to Audiobookshelf.`,
      );
    } catch (err) {
      void refreshLibrary();
      showToast(err instanceof Error ? err.message : 'Audiobookshelf upload failed.', 'error');
    }
  };

  const handleClearOfflineCache = async () => {
    await clearAllOfflineAudio();
    await refreshOfflineIndex();
    showToast('Cleared all locally cached chapter audio.');
  };

  const selectedBook = useMemo(
    () => books.find((b) => b.id === selectedBookId) || null,
    [books, selectedBookId],
  );

  const filteredBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return books.filter((b) => {
      if (q && !`${b.title} ${b.author}`.toLowerCase().includes(q)) return false;
      if (libraryFilter === 'ready') return b.chapters.some((c) => c.status === 'ready');
      if (libraryFilter === 'offline') {
        return b.chapters.some((c) => offlineKeys.has(audioKey(b.id, c.index)));
      }
      return true;
    });
  }, [books, searchQuery, libraryFilter, offlineKeys]);

  const activeQueueCount = queue.jobs.filter((j) => j.status === 'queued' || j.status === 'running').length;

  const navItems: { id: NavTab; label: string; icon: React.ReactNode; count?: number }[] = [
    { id: 'library', label: 'Library', icon: <Library className="w-4 h-4" /> },
    { id: 'queue', label: 'Queue', icon: <ListMusic className="w-4 h-4" />, count: activeQueueCount || undefined },
    { id: 'voices', label: 'Voices', icon: <Mic className="w-4 h-4" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
    { id: 'self-host', label: 'Self-Host', icon: <Container className="w-4 h-4" /> },
  ];

  const handleNavClick = (id: NavTab) => {
    setActiveTab(id);
    if (id !== 'library') setSelectedBookId(null);
    setMobileNavOpen(false);
  };

  // Auth Gate
  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] dark:bg-[#0B1120] flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-[#0F766E]" />
      </div>
    );
  }

  if (!currentUser) {
    return (
      <LoginScreen
        needsSetup={needsSetup}
        envAdminEnabled={envAdminEnabled}
        onAuthenticated={(token, user) => {
          setAuthToken(token);
          setCurrentUser(user);
          setNeedsSetup(false);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#111827] dark:bg-[#0B1120] dark:text-[#F1F5F9]">
      <audio
        ref={audioElRef}
        onTimeUpdate={() => {
          if (!isStreamingLive && audioElRef.current) setCurrentTime(audioElRef.current.currentTime);
        }}
        onLoadedMetadata={() => {
          if (!isStreamingLive && audioElRef.current && Number.isFinite(audioElRef.current.duration)) {
            setDuration(audioElRef.current.duration);
          }
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => {
          if (!isStreamingLive) setIsPlaying(false);
        }}
        onEnded={() => {
          if (!playerBook || playerChapterIndex === null) return;
          if (playerChapterIndex + 1 < playerBook.chapters.length) navigateChapter(1);
          else setIsPlaying(false);
        }}
      />

      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden lg:flex w-[240px] flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="h-16 px-6 flex items-center justify-between border-b border-slate-100 dark:border-slate-800/80">
          <button
            type="button"
            onClick={() => {
              setActiveTab('library');
              setSelectedBookId(null);
            }}
            className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="w-7 h-7 rounded-lg bg-[#0F766E] text-white flex items-center justify-center">
              <BookOpen className="w-4 h-4" />
            </span>
            Bindery
          </button>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-teal-50 text-[#0F766E] dark:bg-teal-950/50 dark:text-teal-400'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-3">
                  {item.icon}
                  {item.label}
                </span>
                {item.count ? (
                  <span className="font-mono text-xs tabular-nums text-[#0F766E] dark:text-teal-400">
                    {item.count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="p-4 space-y-3 border-t border-slate-100 dark:border-slate-800/80">
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="min-w-0">
              <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                {currentUser.displayName}
              </p>
              <p className="text-slate-500 dark:text-slate-400 capitalize">{currentUser.role}</p>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              title="Sign out"
              aria-label="Sign out"
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800/80">
            <span>Offline vault</span>
            <span className="font-mono tabular-nums">{formatBytes(offlineTotalBytes)}</span>
          </div>
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            {darkMode ? 'Light mode' : 'Dark mode'}
          </button>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="sticky top-0 z-30 flex lg:hidden h-14 items-center justify-between gap-4 px-4 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileNavOpen((v) => !v)}
            aria-label="Toggle navigation menu"
            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <span className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            Bindery
          </span>
        </div>
        <button
          type="button"
          onClick={() => setUploadOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap"
        >
          <Upload className="w-3.5 h-3.5" />
          Upload
        </button>
      </header>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between shadow-xl">
            <div className="space-y-4">
              <div className="flex items-center justify-between px-2">
                <span className="text-lg font-bold text-slate-900 dark:text-slate-100">Bindery</span>
                <button type="button" onClick={() => setMobileNavOpen(false)} className="p-1.5 text-slate-500" aria-label="Close menu">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <nav className="space-y-1">
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium ${
                      activeTab === item.id
                        ? 'bg-teal-50 text-[#0F766E] dark:bg-teal-950/50 dark:text-teal-400'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      {item.icon}
                      {item.label}
                    </span>
                    {item.count ? <span className="font-mono text-xs">{item.count}</span> : null}
                  </button>
                ))}
              </nav>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between px-2 pb-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="truncate">{currentUser.displayName}</span>
                <button type="button" onClick={() => void handleLogout()} className="text-slate-700 dark:text-slate-200 hover:underline">
                  Sign out
                </button>
              </div>
              <PWAInstallButton />
              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                {darkMode ? 'Light mode' : 'Dark mode'}
              </button>
            </div>
          </div>
          <div className="flex-1 bg-black/40" onClick={() => setMobileNavOpen(false)} />
        </div>
      )}

      {/* Main Content Area */}
      <main className={`lg:pl-[240px] ${playerBook && playerChapter ? 'pb-28' : 'pb-12'}`}>
        <div className="mx-auto max-w-6xl px-5 sm:px-8 py-8">
          {!isOnline && (
            <div className="mb-6 flex items-center gap-2.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>Offline mode — you can play any chapters previously saved in your offline vault.</span>
            </div>
          )}

          {activeTab === 'library' && selectedBook ? (
            <BookDetailView
              book={selectedBook}
              voices={voices}
              styles={styles}
              activeBookId={playerBookId}
              activeChapterIndex={playerChapterIndex}
              isPlaying={isPlaying}
              isStreamingLive={isStreamingLive}
              offlineKeys={offlineKeys}
              savingOfflineKey={savingOfflineKey}
              isOnline={isOnline}
              audiobookshelfConfigured={audiobookshelfConfigured}
              onBack={() => setSelectedBookId(null)}
              onUpdateBookSettings={(patch) => void handleUpdateBookSettings(selectedBook.id, patch)}
              onConvertBook={(onlyPending) => void handleConvertBook(selectedBook, onlyPending)}
              onConvertChapter={(idx) => void handleConvertChapter(selectedBook, idx)}
              onPlayChapter={(b, c) => void playSavedChapter(b, c)}
              onStreamChapter={(b, c) => void streamChapterLive(b, c)}
              onToggleOfflineChapter={(b, c) => void toggleOfflineChapter(b, c)}
              onSaveBookOffline={(b) => void saveBookOffline(b)}
              onSendToAudiobookshelf={handleSendToAudiobookshelf}
              onDeleteBook={(b) => void handleDeleteBook(b)}
            />
          ) : activeTab === 'library' ? (
            <div className="space-y-8">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                    Library
                  </h1>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    {books.length === 0
                      ? 'Upload EPUB books to stream narration live or convert chapters in batches.'
                      : `${books.length} ${books.length === 1 ? 'book' : 'books'} · ${books.reduce((n, b) => n + b.chapters.filter((c) => c.status === 'ready').length, 0)} chapters ready`}
                  </p>
                </div>

                <div className="flex items-center gap-2.5">
                  {batchSelectedIds.size > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleBatchConvertSelected()}
                      className="inline-flex items-center gap-2 rounded-lg border border-[#0F766E] text-[#0F766E] dark:text-teal-400 dark:border-teal-500 px-3.5 py-2 text-sm font-medium hover:bg-teal-50 dark:hover:bg-teal-950/40 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <ListPlus className="w-4 h-4" />
                      Convert {batchSelectedIds.size} selected
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setUploadOpen(true)}
                    disabled={!isOnline}
                    className="hidden sm:inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D655E] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-4 h-4" />
                    Upload EPUB
                  </button>
                </div>
              </div>

              {books.length > 0 && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter by title or author..."
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/40"
                    />
                  </div>

                  <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 self-start sm:self-auto">
                    {(
                      [
                        ['all', 'All books'],
                        ['ready', 'Converted'],
                        ['offline', 'Offline'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setLibraryFilter(id)}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          libraryFilter === id
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {loadingLibrary ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                  {[1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className="h-52 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
                    />
                  ))}
                </div>
              ) : books.length === 0 ? (
                <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
                  <div className="lg:col-span-6 p-8 sm:p-10 flex flex-col justify-center space-y-6">
                    <div>
                      <h2 className="font-serif text-3xl font-semibold leading-tight tracking-tight text-slate-900 dark:text-slate-100 text-balance">
                        Turn any EPUB into a personal audiobook.
                      </h2>
                      <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400 max-w-md">
                        Drop one or several EPUB files to extract chapters automatically. Listen immediately with on-the-fly streaming, clone custom voices, tune speed and pitch, or queue full books for offline listening.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setUploadOpen(true)}
                        disabled={!isOnline}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#0D655E] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Upload className="w-4 h-4" />
                        Upload EPUB files
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleLoadSample('voyage')}
                        disabled={loadingSample !== null || !isOnline}
                        className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {loadingSample === 'voyage' ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <BookOpen className="w-4 h-4" />
                        )}
                        Load sample book
                      </button>
                    </div>

                    <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>Voice cloning</span>
                      <span aria-hidden="true">·</span>
                      <span>Live streaming</span>
                      <span aria-hidden="true">·</span>
                      <span>Offline playback</span>
                      <span aria-hidden="true">·</span>
                      <span>Docker ready</span>
                    </div>
                  </div>

                  <div className="lg:col-span-6 relative min-h-[260px] bg-slate-200 dark:bg-slate-800">
                    <img
                      src={HERO_DESK_IMAGE}
                      alt="Open clothbound book beside studio headphones on a pale oak desk"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                </section>
              ) : filteredBooks.length === 0 ? (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center">
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    No books match your current search or filter.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                  {filteredBooks.map((book) => {
                    const readyCount = book.chapters.filter((c) => c.status === 'ready').length;
                    const offlineCount = book.chapters.filter((c) =>
                      offlineKeys.has(audioKey(book.id, c.index)),
                    ).length;
                    const pct = book.chapters.length
                      ? Math.round((readyCount / book.chapters.length) * 100)
                      : 0;
                    const isChecked = batchSelectedIds.has(book.id);

                    return (
                      <article
                        key={book.id}
                        className="group relative rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-slate-300 dark:hover:border-slate-700 transition-colors flex flex-col justify-between gap-4"
                      >
                        <div className="flex gap-4 items-start">
                          <button type="button" onClick={() => setSelectedBookId(book.id)} className="shrink-0 cursor-pointer">
                            <BookCover
                              book={book}
                              className="w-20 aspect-[3/4] rounded-lg border border-slate-200/80 dark:border-slate-700/60"
                            />
                          </button>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedBookId(book.id)}
                                className="text-left font-serif text-lg font-semibold leading-snug text-slate-900 dark:text-slate-100 group-hover:text-[#0F766E] dark:group-hover:text-teal-400 transition-colors line-clamp-2 cursor-pointer"
                              >
                                {book.title}
                              </button>
                              <button
                                type="button"
                                role="checkbox"
                                aria-checked={isChecked}
                                aria-label={`Select ${book.title} for batch conversion`}
                                onClick={() => {
                                  setBatchSelectedIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(book.id)) next.delete(book.id);
                                    else next.add(book.id);
                                    return next;
                                  });
                                }}
                                className={`mt-0.5 w-5 h-5 rounded border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                                  isChecked
                                    ? 'bg-[#0F766E] border-[#0F766E] text-white'
                                    : 'border-slate-300 dark:border-slate-600 hover:border-[#0F766E]'
                                }`}
                              >
                                {isChecked && <Check className="w-3.5 h-3.5" />}
                              </button>
                            </div>

                            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 truncate">
                              {book.author}
                            </p>

                            <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                              <span className="tabular-nums">{book.chapters.length} ch</span>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">
                                {formatReadableDuration(book.totalEstimatedSeconds)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{voiceNameMap.get(book.voice) || book.voice}</span>
                              {offlineCount > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[#0F766E] dark:text-teal-400">
                                    {offlineCount} offline
                                  </span>
                                </>
                              )}
                              {book.audiobookshelfStatus === 'synced' && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[#0F766E] dark:text-teal-400">In ABS</span>
                                </>
                              )}
                              {book.audiobookshelfStatus === 'uploading' && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-amber-600 dark:text-amber-400">Sending to ABS…</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="space-y-3">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                              <span className="tabular-nums">
                                {readyCount}/{book.chapters.length} chapters converted
                              </span>
                              <span className="font-mono tabular-nums">{pct}%</span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-[#0F766E] transition-all duration-300"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => setSelectedBookId(book.id)}
                              className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-[#0F766E] dark:hover:text-teal-400 cursor-pointer"
                            >
                              View chapters
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const firstReady = book.chapters.find((c) => c.status === 'ready');
                                if (firstReady) void playSavedChapter(book, firstReady);
                                else if (book.chapters[0]) void streamChapterLive(book, book.chapters[0]);
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0D655E] transition-colors cursor-pointer"
                            >
                              <Play className="w-3 h-3 fill-current" />
                              {readyCount > 0 ? 'Listen' : 'Stream live'}
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {books.length === 1 && isOnline && (
                <div className="pt-2 flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                  <span>Want another test EPUB for batch conversion?</span>
                  <button
                    type="button"
                    onClick={() => void handleLoadSample('essay')}
                    disabled={loadingSample !== null}
                    className="font-medium text-[#0F766E] dark:text-teal-400 hover:underline cursor-pointer"
                  >
                    {loadingSample === 'essay' ? 'Loading...' : 'Add Walden excerpt'}
                  </button>
                </div>
              )}
            </div>
          ) : activeTab === 'queue' ? (
            <QueueView
              queue={queue}
              onPauseToggle={() => {
                void apiFetch(queue.paused ? '/api/jobs/resume' : '/api/jobs/pause', { method: 'POST' });
              }}
              onClearFinished={() => void apiFetch('/api/jobs/clear', { method: 'POST' })}
              onRetryJob={(id) => void apiFetch(`/api/jobs/${id}/retry`, { method: 'POST' })}
              onRemoveJob={(id) => void apiFetch(`/api/jobs/${id}`, { method: 'DELETE' })}
              onOpenBook={(bookId) => {
                setSelectedBookId(bookId);
                setActiveTab('library');
              }}
            />
          ) : activeTab === 'voices' ? (
            <VoicesView
              voices={voices}
              styles={styles}
              apiConfigured={apiConfigured}
              ttsProvider={ttsProvider}
              localTtsModel={localTtsModel}
              localTtsUrl={localTtsUrl}
              localTtsVoice={localTtsVoice}
              localVoicesSource={localVoicesSource}
              localServerKind={localServerKind}
              localEngines={localEngines}
              isAdmin={currentUser.role === 'admin'}
              onVoicesChange={setVoices}
              onLocalVoicesUpdated={applyVoicesResponse}
              onRefreshVoices={refreshVoices}
              onSetDefaultLocalVoice={handleSetDefaultLocalVoice}
              onNotify={showToast}
            />
          ) : activeTab === 'settings' ? (
            <SettingsView
              currentUser={currentUser}
              voices={voices}
              styles={styles}
              onNotify={showToast}
              onSettingsSaved={() => {
                // Reload library and voice catalog after DATA_DIR or TTS engine changes
                void refreshLibrary();
                void refreshVoices(true).catch(() => undefined);
              }}
            />
          ) : (
            <SelfHostView
              offlineTotalBytes={offlineTotalBytes}
              offlineChapterCount={offlineKeys.size}
              onClearOfflineCache={() => void handleClearOfflineCache()}
            />
          )}
        </div>
      </main>

      <PlayerBar
        book={playerBook}
        chapter={playerChapter}
        isPlaying={isPlaying}
        isBuffering={isBuffering}
        isStreamingLive={isStreamingLive}
        currentTime={currentTime}
        duration={duration}
        speed={playbackSpeed}
        pitch={playbackPitch}
        volume={volume}
        muted={muted}
        isOfflineSaved={
          Boolean(playerBook && playerChapter && offlineKeys.has(audioKey(playerBook.id, playerChapter.index)))
        }
        savingOffline={
          Boolean(
            playerBook &&
              playerChapter &&
              savingOfflineKey === audioKey(playerBook.id, playerChapter.index),
          )
        }
        pitchProcessing={pitchProcessing}
        onTogglePlay={handleTogglePlay}
        onSeek={handleSeek}
        onSkipRelative={handleSkipRelative}
        onPrevChapter={() => navigateChapter(-1)}
        onNextChapter={() => navigateChapter(1)}
        hasPrevChapter={Boolean(playerChapterIndex !== null && playerChapterIndex > 0)}
        hasNextChapter={Boolean(
          playerBook && playerChapterIndex !== null && playerChapterIndex < playerBook.chapters.length - 1,
        )}
        onSpeedChange={setPlaybackSpeed}
        onPitchChange={setPlaybackPitch}
        onVolumeChange={(v) => {
          setVolume(v);
          if (v > 0 && muted) setMuted(false);
        }}
        onToggleMute={() => setMuted((m) => !m)}
        onToggleOffline={() => {
          if (playerBook && playerChapter) void toggleOfflineChapter(playerBook, playerChapter);
        }}
        onOpenBook={() => {
          if (playerBook) {
            setSelectedBookId(playerBook.id);
            setActiveTab('library');
          }
        }}
      />

      <UploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        voices={voices}
        styles={styles}
        defaultVoice={
          ttsProvider === 'local'
            ? localTtsVoice || (localServerKind === 'voicestudio' ? 'default' : voices[0]?.id)
            : 'Kore'
        }
        ttsProvider={ttsProvider}
        onUploaded={(created, autoConvert, errors) => {
          if (created.length > 0) {
            setBooks((prev) => {
              const createdIds = new Set(created.map((b) => b.id));
              const next = [...created, ...prev.filter((b) => !createdIds.has(b.id))];
              void cacheBooksMetadata(next);
              return next;
            });
            void refreshLibrary();
            showToast(
              autoConvert
                ? `Added ${created.length} book${created.length === 1 ? '' : 's'} and queued chapters for conversion.`
                : `Added ${created.length} book${created.length === 1 ? '' : 's'} to your library.`,
            );
            if (autoConvert) setActiveTab('queue');
          }
          if (errors.length > 0) {
            showToast(`Skipped ${errors[0].fileName}: ${errors[0].error}`, 'error');
          }
        }}
      />

      {toast && (
        <div
          role="status"
          className={`fixed right-5 z-50 rounded-xl px-4 py-3 text-sm font-medium shadow-lg border transition-all ${
            playerBook && playerChapter ? 'bottom-24' : 'bottom-5'
          } ${
            toast.type === 'error'
              ? 'bg-red-600 text-white border-red-700'
              : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-800 dark:border-slate-200'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
