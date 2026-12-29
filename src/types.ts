export type VoiceId = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr' | (string & {});

export type BaseVoiceId = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export type NarrationStyleId = 'natural' | 'calm' | 'expressive' | 'documentary';

export type UserRole = 'admin' | 'listener';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
  lastLoginAt?: string;
}

export interface AuthStatusResponse {
  needsSetup: boolean;
  envAdminEnabled: boolean;
  authenticated: boolean;
  user: AuthUser | null;
}

export type TtsProvider = 'gemini' | 'local';

export type LocalServerKind = 'voicestudio' | 'kokoro' | 'generic';

export interface LocalTtsEngineInfo {
  id: string;
  name: string;
  cloning?: boolean;
  devices?: string[];
}

export interface AppSettings {
  dataDir: string;
  maxUploadMb: number;
  maxBatchFiles: number;
  defaultVoice: VoiceId;
  defaultStyle: NarrationStyleId;
  defaultSpeed: number;
  defaultPitch: number;
  autoCacheOffline: boolean;
  ttsProvider: TtsProvider;
  localTtsUrl: string;
  localTtsModel: string;
  localTtsVoice: string;
  dailyRequestLimit: number;
  rpmLimit: number;
  pauseOnSoftLimit: boolean;
  audiobookshelfEnabled: boolean;
  audiobookshelfUrl: string;
  audiobookshelfLibraryId: string;
  audiobookshelfFolderId: string;
  audiobookshelfScanAfterUpload: boolean;
  updatedAt: string;
}

export interface AudiobookshelfFolder {
  id: string;
  name: string;
  fullPath: string;
}

export interface AudiobookshelfLibrary {
  id: string;
  name: string;
  mediaType: string;
  folders: AudiobookshelfFolder[];
}

export interface AudiobookshelfTestResult {
  ok: boolean;
  message: string;
  endpoint?: string;
  latencyMs?: number;
  libraries?: AudiobookshelfLibrary[];
}

export interface UsageDayRecord {
  date: string;
  requests: number;
  geminiRequests: number;
  localRequests: number;
  characters: number;
  audioSeconds: number;
  rateLimitHits: number;
}

export interface UsageSnapshot {
  today: UsageDayRecord;
  requestsLastMinute: number;
  totalRequests: number;
  totalCharacters: number;
  totalAudioSeconds: number;
  history: UsageDayRecord[];
  cooldownUntil: string | null;
  lastRateLimitMessage: string | null;
  updatedAt: string;
}

export interface LocalTtsTestResult {
  ok: boolean;
  message: string;
  endpoint?: string;
  latencyMs?: number;
  voices?: string[];
  serverKind?: LocalServerKind;
  engines?: LocalTtsEngineInfo[];
}

export interface StorageStats {
  dataDir: string;
  configDir: string;
  epubsBytes: number;
  audioBytes: number;
  coversBytes: number;
  voicesBytes: number;
  modelsBytes: number;
  totalBytes: number;
  writable: boolean;
}

export interface VoiceOption {
  id: VoiceId;
  name: string;
  genderLabel: string;
  tone: string;
  bestFor: string;
  sampleLine: string;
  kind?: 'builtin' | 'clone' | 'model';
  profileKind?: 'profile' | 'alias' | 'clone' | 'design';
  baseVoice?: BaseVoiceId;
  language?: string;
  accent?: string;
  gender?: 'female' | 'male' | 'neutral';
  instruct?: string;
  styleDirective?: string;
  pitchOffset?: number;
  referenceTranscript?: string;
  modelFileName?: string;
  modelFormat?: string;
  modelBytes?: number;
  modelSha256?: string;
  hasSampleAudio?: boolean;
  sampleBytes?: number;
  sampleMime?: string;
  notes?: string;
  createdAt?: string;
}

export interface VoicesResponse {
  voices: VoiceOption[];
  styles: StylePreset[];
  apiConfigured: boolean;
  ttsProvider: TtsProvider;
  localTtsModel?: string;
  localTtsUrl?: string;
  localTtsVoice?: string;
  localVoicesSource?: 'live' | 'catalog';
  localServerKind?: LocalServerKind;
  localEngines?: LocalTtsEngineInfo[];
}

export interface StylePreset {
  id: NarrationStyleId;
  label: string;
  description: string;
  directive: string;
}

export type ChapterStatus = 'pending' | 'queued' | 'generating' | 'ready' | 'error';

export interface Chapter {
  index: number;
  title: string;
  text: string;
  wordCount: number;
  estimatedSeconds: number;
  status: ChapterStatus;
  audioFile?: string;
  audioBytes?: number;
  durationSeconds?: number;
  voice?: VoiceId;
  style?: NarrationStyleId;
  speed?: number;
  pitch?: number;
  error?: string;
  updatedAt?: string;
}

export interface Book {
  id: string;
  title: string;
  author: string;
  description?: string;
  language: string;
  sourceFileName: string;
  coverUrl?: string;
  fallbackCover?: string;
  createdAt: string;
  updatedAt: string;
  voice: VoiceId;
  style: NarrationStyleId;
  speed: number;
  pitch: number;
  chapters: Chapter[];
  totalWords: number;
  totalEstimatedSeconds: number;
  audiobookshelfStatus?: 'idle' | 'uploading' | 'synced' | 'error';
  audiobookshelfSyncedAt?: string;
  audiobookshelfError?: string;
}

export type JobStatus = 'queued' | 'running' | 'paused' | 'completed' | 'error' | 'cancelled';

export interface ConversionJob {
  id: string;
  bookId: string;
  bookTitle: string;
  chapterIndex: number;
  chapterTitle: string;
  voice: VoiceId;
  style: NarrationStyleId;
  speed: number;
  pitch: number;
  status: JobStatus;
  progress: number;
  chunkCurrent?: number;
  chunkTotal?: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface QueueState {
  paused: boolean;
  jobs: ConversionJob[];
}

export interface LibrarySnapshot {
  books: Book[];
  queue: QueueState;
  apiConfigured: boolean;
  audiobookshelfConfigured?: boolean;
}

export type SecretSource = 'env' | 'settings' | 'none';

export interface IntegrationSecretsStatus {
  audiobookshelfApiKey: SecretSource;
  localTtsApiKey: SecretSource;
  localTtsPin: SecretSource;
}

