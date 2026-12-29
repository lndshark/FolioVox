import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import {
  buildSampleEpubBuffer,
  parseEpubBuffer,
  parsePlainTextBuffer,
} from './server/epub.ts';
import {
  convertAudioFileToM4b,
  encodePcmToM4b,
  findBookCoverPath,
  getAudioMimeType,
  mergeChaptersToM4b,
} from './server/audio.ts';
import {
  hasAudiobookshelfApiKey,
  isAudiobookshelfReady,
  isSafeAbsId,
  testAudiobookshelfConnection,
  uploadM4bToAudiobookshelf,
  validateAudiobookshelfUrl,
} from './server/audiobookshelf.ts';
import {
  getSecretStatus,
  sanitizeSecretInput,
  updateStoredSecrets,
} from './server/secrets.ts';
import {
  buildLocalVoiceCatalog,
  createVoiceStudioProfile,
  deleteVoiceStudioProfile,
  hasLocalTtsApiKey,
  invalidateLocalVoicesCache,
  isSafeLocalVoiceId,
  streamWithLocalTts,
  synthesizeWithLocalTts,
  testLocalTtsConnection,
  validateLocalTtsUrl,
} from './server/localTts.ts';
import {
  checkSoftLimits,
  getUsageSnapshot,
  recordRateLimitHit,
  recordTtsRequest,
  resetTodayUsage,
} from './server/usage.ts';
import {
  STYLE_PRESETS,
  computeWavDurationSeconds,
  formatGeminiError,
  hasGeminiApiKey,
  isValidStyle,
  parseRetryAfterMs,
  sleepWithSignal,
  splitTextIntoChunks,
  streamTextToPcm,
  stripWavHeaderIfPresent,
  synthesizeTextToWavBuffer,
  wrapPcmInWav,
} from './server/tts.ts';
import {
  authenticateCredentials,
  bootstrapFirstAdmin,
  createManagedUser,
  createSessionForUser,
  deleteManagedUser,
  extractBearerToken,
  getAuthenticatedUser,
  getEnvAdminConfig,
  listPublicUsers,
  needsInitialSetup,
  requireAdmin,
  requireAuth,
  revokeSession,
  updateManagedUser,
} from './server/auth.ts';
import {
  computeStorageStats,
  copyDirectoryRecursive,
  ensureDataDirectories,
  getDataPaths,
  loadSettings,
  saveSettings,
  validateDataDir,
} from './server/config.ts';
import {
  analyzeVoiceSampleWithGemini,
  detectModelFormat,
  getAllVoiceOptions,
  loadCustomVoices,
  resolveVoiceForSynthesis,
  saveCustomVoices,
  toVoiceOption,
  type CustomVoiceRecord,
} from './server/voices.ts';
import type {
  AppSettings,
  AuthUser,
  BaseVoiceId,
  Book,
  ConversionJob,
  LibrarySnapshot,
  NarrationStyleId,
  UserRole,
  VoiceId,
} from './src/types.ts';

function resolveServerPort(): number {
  const portFlagIdx = process.argv.findIndex((arg) => arg === '--port' || arg === '-p');
  if (portFlagIdx !== -1 && process.argv[portFlagIdx + 1]) {
    const cliPort = Number(process.argv[portFlagIdx + 1]);
    if (Number.isInteger(cliPort) && cliPort > 0 && cliPort <= 65535) return cliPort;
  }
  const inlineFlag = process.argv.find((arg) => arg.startsWith('--port='));
  if (inlineFlag) {
    const cliPort = Number(inlineFlag.slice('--port='.length));
    if (Number.isInteger(cliPort) && cliPort > 0 && cliPort <= 65535) return cliPort;
  }
  const envPort = Number(process.env.PORT);
  if (Number.isInteger(envPort) && envPort > 0 && envPort <= 65535) return envPort;
  return 3051;
}

const PORT = resolveServerPort();

let settings: AppSettings = loadSettings();
ensureDataDirectories(settings.dataDir);
let paths = getDataPaths(settings.dataDir);

function safeResolve(baseDir: string, ...segments: string[]): string | null {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  if (resolvedTarget === resolvedBase || !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return resolvedTarget;
}

function isSafeId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{4,64}$/.test(id);
}

function clamp(num: number, min: number, max: number): number {
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(max, num));
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmp = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

// Persistent state bound to current DATA_DIR
let books: Book[] = [];
let queueState: { paused: boolean; jobs: ConversionJob[] } = { paused: false, jobs: [] };
let customVoices: CustomVoiceRecord[] = [];

function reloadDataStore(): void {
  ensureDataDirectories(settings.dataDir);
  paths = getDataPaths(settings.dataDir);
  books = readJsonFile<Book[]>(paths.libraryFile, []);
  queueState = readJsonFile(paths.queueFile, { paused: false, jobs: [] });
  customVoices = loadCustomVoices(paths.customVoicesFile);

  let dirtyRestart = false;
  for (const job of queueState.jobs) {
    if (job.status === 'running') {
      job.status = 'queued';
      job.progress = 0;
      dirtyRestart = true;
    }
  }
  for (const book of books) {
    if (book.audiobookshelfStatus === 'uploading') {
      book.audiobookshelfStatus = 'idle';
      dirtyRestart = true;
    }
    for (const ch of book.chapters) {
      if (ch.status === 'generating') {
        ch.status = ch.audioFile ? 'ready' : 'pending';
        dirtyRestart = true;
      }
    }
  }
  if (dirtyRestart) persistState();
}

function persistState(): void {
  writeJsonAtomic(paths.libraryFile, books);
  writeJsonAtomic(paths.queueFile, queueState);
}

function persistCustomVoices(): void {
  saveCustomVoices(paths.customVoicesFile, customVoices);
}

reloadDataStore();

// Helper to check built-in, custom, or valid local TTS voice ID
function isKnownVoice(voiceId: string): boolean {
  if (settings.ttsProvider === 'local' && isSafeLocalVoiceId(voiceId)) {
    return true;
  }
  return getAllVoiceOptions(customVoices).some((v) => v.id === voiceId);
}

// Real-time Server-Sent Events hub
const sseClients = new Set<Response>();

function isTtsConfigured(): boolean {
  if (settings.ttsProvider === 'local') {
    return Boolean(settings.localTtsUrl && settings.localTtsUrl.trim().length > 0);
  }
  return hasGeminiApiKey();
}

function getSnapshot(): LibrarySnapshot {
  return {
    books,
    queue: queueState,
    apiConfigured: isTtsConfigured(),
    audiobookshelfConfigured: isAudiobookshelfReady(settings),
  };
}

function broadcastSnapshot(): void {
  const payload = `event: state\ndata: ${JSON.stringify(getSnapshot())}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

let workerActive = false;
const absUploadInFlight = new Set<string>();

function findBook(bookId: string): Book | undefined {
  return books.find((b) => b.id === bookId);
}

function ensureBookAudioDir(bookId: string): string | null {
  const dir = safeResolve(paths.audioDir, bookId);
  if (!dir) return null;
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function buildMergedM4bForBook(book: Book): Promise<{
  outputPath: string;
  fileName: string;
  cleanup: () => void;
}> {
  const readyChapters = book.chapters
    .filter((ch) => ch.audioFile)
    .sort((a, b) => a.index - b.index);
  if (readyChapters.length === 0) {
    throw new Error('No generated chapters available to export yet.');
  }

  const chapterInputs: Array<{ filePath: string; title: string; fallbackSeconds?: number }> = [];
  for (const ch of readyChapters) {
    if (!ch.audioFile) continue;
    const filePath = safeResolve(paths.audioDir, book.id, ch.audioFile);
    if (!filePath || !fs.existsSync(filePath)) continue;
    chapterInputs.push({
      filePath,
      title: ch.title,
      fallbackSeconds: ch.durationSeconds || ch.estimatedSeconds,
    });
  }

  if (chapterInputs.length === 0) {
    throw new Error('Generated chapter audio files are missing on disk.');
  }

  const coverPath = findBookCoverPath(paths.coversDir, book.id);
  const { outputPath, cleanup } = await mergeChaptersToM4b({
    chapters: chapterInputs,
    title: book.title,
    author: book.author,
    coverPath,
  });
  const slug = book.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'audiobook';
  return { outputPath, fileName: `${slug}.m4b`, cleanup };
}

async function pushBookToAudiobookshelf(book: Book): Promise<{ scanned: boolean }> {
  if (absUploadInFlight.has(book.id)) {
    throw new Error('This audiobook is already being uploaded to Audiobookshelf.');
  }
  if (!isAudiobookshelfReady(settings)) {
    throw new Error('Audiobookshelf is not configured. Check Settings → Audiobookshelf.');
  }

  absUploadInFlight.add(book.id);
  book.audiobookshelfStatus = 'uploading';
  book.audiobookshelfError = undefined;
  book.updatedAt = new Date().toISOString();
  persistState();
  broadcastSnapshot();

  let cleanupMerged: (() => void) | null = null;
  try {
    const merged = await buildMergedM4bForBook(book);
    cleanupMerged = merged.cleanup;

    const { scanned } = await uploadM4bToAudiobookshelf({
      settings,
      filePath: merged.outputPath,
      fileName: merged.fileName,
      title: book.title,
      author: book.author,
    });

    book.audiobookshelfStatus = 'synced';
    book.audiobookshelfSyncedAt = new Date().toISOString();
    book.audiobookshelfError = undefined;
    book.updatedAt = new Date().toISOString();
    persistState();
    broadcastSnapshot();
    return { scanned };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Audiobookshelf upload failed.';
    book.audiobookshelfStatus = 'error';
    book.audiobookshelfError = message;
    book.updatedAt = new Date().toISOString();
    persistState();
    broadcastSnapshot();
    throw err;
  } finally {
    cleanupMerged?.();
    absUploadInFlight.delete(book.id);
  }
}

function maybeAutoSyncBookToAudiobookshelf(book: Book): void {
  if (!settings.audiobookshelfEnabled || !isAudiobookshelfReady(settings)) return;
  if (absUploadInFlight.has(book.id)) return;
  if (book.chapters.length === 0) return;
  const allReady = book.chapters.every((ch) => ch.status === 'ready' && Boolean(ch.audioFile));
  if (!allReady) return;
  const hasActiveJobs = queueState.jobs.some(
    (j) => j.bookId === book.id && (j.status === 'queued' || j.status === 'running'),
  );
  if (hasActiveJobs) return;

  void pushBookToAudiobookshelf(book).catch((err) => {
    console.error(`[Audiobookshelf] Auto-upload failed for "${book.title}":`, err);
  });
}

async function convertChapterToDisk(opts: {
  book: Book;
  chapterIndex: number;
  voice: VoiceId;
  style: NarrationStyleId;
  speed: number;
  pitch: number;
  onProgress?: (current: number, total: number) => void;
}): Promise<{ fileName: string; bytes: number; durationSeconds: number }> {
  const chapter = opts.book.chapters[opts.chapterIndex];
  if (!chapter) throw new Error('Chapter not found');

  const bookAudioDir = ensureBookAudioDir(opts.book.id);
  if (!bookAudioDir) throw new Error('Invalid audio directory path');

  const provider = settings.ttsProvider;
  const chunks = splitTextIntoChunks(chapter.text, provider === 'local' ? 1800 : 3000);
  if (chunks.length === 0) throw new Error('Chapter text is empty');

  const resolved = resolveVoiceForSynthesis(opts.voice, customVoices, opts.pitch);

  const pcmParts: Buffer[] = [];
  for (let i = 0; i < chunks.length; i++) {
    opts.onProgress?.(i, chunks.length);
    const limitCheck = checkSoftLimits(settings, provider);
    if (!limitCheck.allowed) {
      const err = new Error(limitCheck.reason) as Error & { isSoftLimit?: boolean; isDailySoftLimit?: boolean };
      err.isSoftLimit = true;
      err.isDailySoftLimit = Boolean(limitCheck.isDaily);
      throw err;
    }

    let pcmChunk: Buffer;
    if (provider === 'local') {
      pcmChunk = await synthesizeWithLocalTts({
        text: chunks[i],
        voice: opts.voice,
        speed: opts.speed,
        settings,
      });
    } else {
      const wavOrPcm = await synthesizeTextToWavBuffer({
        text: chunks[i],
        voice: resolved.baseVoice,
        language: resolved.language,
        style: opts.style,
        speed: opts.speed,
        pitch: resolved.effectivePitch,
        extraStyleDirective: resolved.extraStyleDirective,
        maxRetries: 4,
        maxWaitMs: 65_000,
      });
      pcmChunk = stripWavHeaderIfPresent(wavOrPcm);
    }

    recordTtsRequest({
      provider,
      characters: chunks[i].length,
      audioSeconds: computeWavDurationSeconds(pcmChunk.length),
    });

    pcmParts.push(pcmChunk);
    if (i < chunks.length - 1) {
      pcmParts.push(Buffer.alloc(24000 * 2 * 0.25));
      if (provider === 'gemini') {
        // Gentle pacing between chunk requests reduces RPM rate-limit spikes
        await sleepWithSignal(1200);
      }
    }
    opts.onProgress?.(i + 1, chunks.length);
  }

  const combinedPcm = Buffer.concat(pcmParts);
  const fileName = `chapter-${String(opts.chapterIndex + 1).padStart(3, '0')}.m4b`;
  const outputPath = safeResolve(bookAudioDir, fileName);
  if (!outputPath) throw new Error('Invalid output file path');

  const coverPath = findBookCoverPath(paths.coversDir, opts.book.id);
  const { bytes } = await encodePcmToM4b({
    pcmBuffer: combinedPcm,
    outputPath,
    title: chapter.title,
    artist: opts.book.author,
    album: opts.book.title,
    trackNumber: opts.chapterIndex + 1,
    totalTracks: opts.book.chapters.length,
    coverPath,
  });

  // Clean up any legacy WAV file for the same chapter index
  const legacyWavPath = safeResolve(bookAudioDir, `chapter-${String(opts.chapterIndex + 1).padStart(3, '0')}.wav`);
  if (legacyWavPath && fs.existsSync(legacyWavPath)) {
    try {
      fs.unlinkSync(legacyWavPath);
    } catch {
      // Ignore cleanup errors
    }
  }

  return {
    fileName,
    bytes,
    durationSeconds: computeWavDurationSeconds(combinedPcm.length),
  };
}

async function processQueue(): Promise<void> {
  if (workerActive || queueState.paused) return;
  workerActive = true;

  try {
    while (!queueState.paused) {
      const nextJob = queueState.jobs.find((j) => j.status === 'queued');
      if (!nextJob) break;

      const book = findBook(nextJob.bookId);
      const chapter = book?.chapters[nextJob.chapterIndex];
      if (!book || !chapter) {
        nextJob.status = 'error';
        nextJob.error = 'Book or chapter no longer exists.';
        nextJob.updatedAt = new Date().toISOString();
        persistState();
        broadcastSnapshot();
        continue;
      }

      nextJob.status = 'running';
      nextJob.progress = 5;
      nextJob.error = undefined;
      nextJob.updatedAt = new Date().toISOString();
      chapter.status = 'generating';
      chapter.error = undefined;
      chapter.updatedAt = new Date().toISOString();
      persistState();
      broadcastSnapshot();

      try {
        const result = await convertChapterToDisk({
          book,
          chapterIndex: nextJob.chapterIndex,
          voice: nextJob.voice,
          style: nextJob.style,
          speed: nextJob.speed,
          pitch: nextJob.pitch,
          onProgress: (current, total) => {
            nextJob.chunkCurrent = current;
            nextJob.chunkTotal = total;
            nextJob.progress = Math.max(8, Math.round((current / total) * 100));
            nextJob.updatedAt = new Date().toISOString();
            broadcastSnapshot();
          },
        });

        chapter.status = 'ready';
        chapter.audioFile = result.fileName;
        chapter.audioBytes = result.bytes;
        chapter.durationSeconds = result.durationSeconds;
        chapter.voice = nextJob.voice;
        chapter.style = nextJob.style;
        chapter.speed = nextJob.speed;
        chapter.pitch = nextJob.pitch;
        chapter.updatedAt = new Date().toISOString();
        book.updatedAt = new Date().toISOString();

        nextJob.status = 'completed';
        nextJob.progress = 100;
        nextJob.updatedAt = new Date().toISOString();
        maybeAutoSyncBookToAudiobookshelf(book);
      } catch (err) {
        const typedErr = err as { isSoftLimit?: boolean; isDailySoftLimit?: boolean };
        const formatted = formatGeminiError(err);
        chapter.status = 'error';
        chapter.error = typedErr.isSoftLimit ? (err instanceof Error ? err.message : formatted.message) : formatted.message;
        chapter.updatedAt = new Date().toISOString();

        nextJob.status = 'error';
        nextJob.error = chapter.error;
        nextJob.updatedAt = new Date().toISOString();

        if (formatted.isRateLimit && settings.ttsProvider === 'gemini') {
          recordRateLimitHit({
            retryAfterMs: parseRetryAfterMs(err),
            message: formatted.message,
          });
        }
        if (formatted.isDailyQuota || (typedErr.isSoftLimit && settings.pauseOnSoftLimit)) {
          queueState.paused = true;
        } else if (formatted.isRateLimit) {
          await sleepWithSignal(5000);
        }
      }

      persistState();
      broadcastSnapshot();
      if (!queueState.paused && queueState.jobs.some((j) => j.status === 'queued')) {
        await sleepWithSignal(settings.ttsProvider === 'local' ? 250 : 1500);
      }
    }
  } finally {
    workerActive = false;
  }
}

function enqueueChapterJob(opts: {
  book: Book;
  chapterIndex: number;
  voice?: VoiceId;
  style?: NarrationStyleId;
  speed?: number;
  pitch?: number;
}): ConversionJob {
  const chapter = opts.book.chapters[opts.chapterIndex];
  const existing = queueState.jobs.find(
    (j) =>
      j.bookId === opts.book.id &&
      j.chapterIndex === opts.chapterIndex &&
      (j.status === 'queued' || j.status === 'running'),
  );
  if (existing) return existing;

  const voice = opts.voice && isKnownVoice(opts.voice) ? opts.voice : opts.book.voice;
  const style = opts.style && isValidStyle(opts.style) ? opts.style : opts.book.style;
  const speed = clamp(Number(opts.speed ?? opts.book.speed), 0.6, 1.8);
  const pitch = clamp(Number(opts.pitch ?? opts.book.pitch), -6, 6);

  const now = new Date().toISOString();
  const job: ConversionJob = {
    id: `job_${crypto.randomBytes(6).toString('hex')}`,
    bookId: opts.book.id,
    bookTitle: opts.book.title,
    chapterIndex: opts.chapterIndex,
    chapterTitle: chapter.title,
    voice,
    style,
    speed,
    pitch,
    status: 'queued',
    progress: 0,
    createdAt: now,
    updatedAt: now,
  };

  queueState.jobs.push(job);
  chapter.status = 'queued';
  chapter.error = undefined;
  chapter.updatedAt = now;
  return job;
}

function makeBookUploader() {
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: settings.maxUploadMb * 1024 * 1024,
      files: settings.maxBatchFiles,
    },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (ext === '.epub' || ext === '.txt') {
        cb(null, true);
      } else {
        cb(new Error('Only .epub and .txt files are supported.'));
      }
    },
  });
}

const voiceSampleUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const okExt = ['.wav', '.mp3', '.webm', '.m4a', '.ogg', '.flac'].includes(ext);
    if (okExt || file.mimetype.startsWith('audio/')) {
      cb(null, true);
    } else {
      cb(new Error('Upload a valid audio sample (.wav, .mp3, .webm, .m4a, .ogg, .flac).'));
    }
  },
});

const voiceModelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 250 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (['.onnx', '.safetensors', '.pth', '.pt', '.bin', '.json'].includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Supported model formats: .onnx, .safetensors, .pth, .pt, .bin, .json.'));
    }
  },
});

async function createBookFromBuffer(opts: {
  buffer: Buffer;
  originalName: string;
  voice?: VoiceId;
  style?: NarrationStyleId;
  speed?: number;
  pitch?: number;
  fallbackCover?: string;
}): Promise<Book> {
  const ext = path.extname(opts.originalName).toLowerCase();
  const parsed =
    ext === '.txt'
      ? parsePlainTextBuffer(opts.buffer, opts.originalName)
      : await parseEpubBuffer(opts.buffer, opts.originalName);

  const id = `bk_${crypto.randomBytes(6).toString('hex')}`;
  const storedName = `${id}${ext || '.epub'}`;
  const epubPath = safeResolve(paths.epubsDir, storedName);
  if (epubPath) {
    fs.writeFileSync(epubPath, opts.buffer);
  }

  let coverUrl: string | undefined;
  if (parsed.coverBuffer && parsed.coverExt) {
    const coverPath = safeResolve(paths.coversDir, `${id}.${parsed.coverExt}`);
    if (coverPath) {
      fs.writeFileSync(coverPath, parsed.coverBuffer);
      coverUrl = `/api/books/${id}/cover`;
    }
  }

  const now = new Date().toISOString();
  const voice: VoiceId = opts.voice && isKnownVoice(opts.voice) ? opts.voice : settings.defaultVoice;
  const style: NarrationStyleId =
    opts.style && isValidStyle(opts.style) ? opts.style : settings.defaultStyle;
  const speed = clamp(Number(opts.speed ?? settings.defaultSpeed), 0.6, 1.8);
  const pitch = clamp(Number(opts.pitch ?? settings.defaultPitch), -6, 6);

  const chapters = parsed.chapters.map((ch) => ({
    index: ch.index,
    title: ch.title,
    text: ch.text,
    wordCount: ch.wordCount,
    estimatedSeconds: ch.estimatedSeconds,
    status: 'pending' as const,
  }));

  const totalWords = chapters.reduce((acc, c) => acc + c.wordCount, 0);
  const totalEstimatedSeconds = chapters.reduce((acc, c) => acc + c.estimatedSeconds, 0);

  const book: Book = {
    id,
    title: parsed.title,
    author: parsed.author,
    description: parsed.description,
    language: parsed.language,
    sourceFileName: opts.originalName,
    coverUrl,
    fallbackCover: opts.fallbackCover,
    createdAt: now,
    updatedAt: now,
    voice,
    style,
    speed,
    pitch,
    chapters,
    totalWords,
    totalEstimatedSeconds,
  };

  books.unshift(book);
  persistState();
  broadcastSnapshot();
  return book;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // ---------- Public Health & Auth Endpoints ----------
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', apiConfigured: hasGeminiApiKey() });
  });

  app.get('/api/auth/status', (req, res) => {
    const user = getAuthenticatedUser(req);
    res.json({
      needsSetup: needsInitialSetup(),
      envAdminEnabled: getEnvAdminConfig().enabled,
      authenticated: Boolean(user),
      user,
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    const { username, displayName, password } = req.body ?? {};
    const result = bootstrapFirstAdmin({
      username: typeof username === 'string' ? username : '',
      displayName: typeof displayName === 'string' ? displayName : '',
      password: typeof password === 'string' ? password : '',
    });
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    const session = createSessionForUser(result.user);
    res.status(201).json({ token: session.token, user: session.user });
  });

  app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body ?? {};
    const user = authenticateCredentials(
      typeof username === 'string' ? username : '',
      typeof password === 'string' ? password : '',
    );
    if (!user) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }
    const session = createSessionForUser(user);
    res.json({ token: session.token, user: session.user });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) revokeSession(token);
    res.json({ loggedOut: true });
  });

  // ---------- Protected Application Endpoints ----------
  app.get('/api/library', requireAuth, (_req, res) => {
    res.json(getSnapshot());
  });

  app.get('/api/events', requireAuth, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    res.write(`event: state\ndata: ${JSON.stringify(getSnapshot())}\n\n`);
    sseClients.add(res);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  // ---------- Voices, Voice Cloning & Uploaded Models ----------
  app.get('/api/voices', requireAuth, async (req, res) => {
    const forceRefresh = req.query.refresh === '1';
    if (settings.ttsProvider === 'local') {
      const localCatalog = await buildLocalVoiceCatalog(settings, forceRefresh);
      const localModels = getAllVoiceOptions(customVoices).filter((v) => v.kind === 'model');
      return res.json({
        voices: [...localCatalog.voices, ...localModels],
        styles: STYLE_PRESETS,
        apiConfigured: isTtsConfigured(),
        ttsProvider: 'local',
        localTtsModel: settings.localTtsModel,
        localTtsUrl: settings.localTtsUrl,
        localTtsVoice: settings.localTtsVoice,
        localVoicesSource: localCatalog.source,
        localServerKind: localCatalog.serverKind,
        localEngines: localCatalog.engines,
      });
    }

    res.json({
      voices: getAllVoiceOptions(customVoices),
      styles: STYLE_PRESETS,
      apiConfigured: isTtsConfigured(),
      ttsProvider: 'gemini',
      localTtsModel: settings.localTtsModel,
      localTtsUrl: settings.localTtsUrl,
      localTtsVoice: settings.localTtsVoice,
    });
  });

  app.post('/api/voices/preview', requireAuth, async (req, res) => {
    try {
      const { voice, style, speed, pitch, text } = req.body ?? {};
      const provider = settings.ttsProvider;
      const requestedVoice = typeof voice === 'string' ? voice.trim() : '';
      const validStyle: NarrationStyleId =
        typeof style === 'string' && isValidStyle(style) ? style : 'natural';
      const safeSpeed = clamp(Number(speed ?? 1), 0.6, 1.8);
      const safePitch = clamp(Number(pitch ?? 0), -6, 6);

      const limitCheck = checkSoftLimits(settings, provider);
      if (!limitCheck.allowed) {
        return res.status(429).json({ error: limitCheck.reason });
      }

      let wav: Buffer;
      if (provider === 'local') {
        const localVoiceId =
          requestedVoice && isSafeLocalVoiceId(requestedVoice)
            ? requestedVoice
            : (settings.localTtsVoice || 'default').trim() || 'default';
        const sampleText =
          typeof text === 'string' && text.trim().length > 0
            ? text.trim().slice(0, 280)
            : 'Every morning brought a quiet invitation to see the familiar harbor in new light.';
        const pcm = await synthesizeWithLocalTts({
          text: sampleText,
          voice: localVoiceId,
          speed: safeSpeed,
          settings,
        });
        wav = wrapPcmInWav(pcm);
        recordTtsRequest({
          provider: 'local',
          characters: sampleText.length,
          audioSeconds: computeWavDurationSeconds(pcm.length),
        });
      } else {
        const voiceId = requestedVoice || 'Kore';
        const allVoices = getAllVoiceOptions(customVoices);
        const voiceInfo = allVoices.find((v) => v.id === voiceId) || allVoices[0];
        const resolved = resolveVoiceForSynthesis(voiceInfo.id, customVoices, safePitch);
        const sampleText =
          typeof text === 'string' && text.trim().length > 0
            ? text.trim().slice(0, 280)
            : voiceInfo.sampleLine;
        wav = await synthesizeTextToWavBuffer({
          text: sampleText,
          voice: resolved.baseVoice,
          language: resolved.language,
          style: validStyle,
          speed: safeSpeed,
          pitch: resolved.effectivePitch,
          extraStyleDirective: resolved.extraStyleDirective,
        });
        recordTtsRequest({
          provider: 'gemini',
          characters: sampleText.length,
          audioSeconds: computeWavDurationSeconds(stripWavHeaderIfPresent(wav).length),
        });
      }

      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Content-Length', String(wav.length));
      res.setHeader('Cache-Control', 'no-store');
      res.send(wav);
    } catch (err) {
      const formatted = formatGeminiError(err);
      if (formatted.isRateLimit && settings.ttsProvider === 'gemini') {
        recordRateLimitHit({
          retryAfterMs: parseRetryAfterMs(err),
          message: formatted.message,
        });
      }
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // VoiceStudio proxy: clone a voice profile from reference audio
  app.post('/api/voices/voicestudio/clone', requireAuth, (req, res) => {
    voiceSampleUpload.single('sample')(req, res, async (uploadErr) => {
      if (uploadErr) {
        return res.status(400).json({ error: uploadErr.message || 'Reference audio upload failed.' });
      }
      if (settings.ttsProvider !== 'local') {
        return res.status(400).json({ error: 'Switch to Local TTS (VoiceStudio) in Settings first.' });
      }
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'Please upload or record a reference audio sample.' });
      }
      const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 80) : '';
      if (!name) {
        return res.status(400).json({ error: 'Please provide a name for this voice profile.' });
      }

      try {
        const created = await createVoiceStudioProfile({
          settings,
          name,
          kind: 'clone',
          refAudioBuffer: file.buffer,
          refAudioName: file.originalname,
          refAudioMime: file.mimetype?.startsWith('audio/') ? file.mimetype.split(';')[0] : 'audio/wav',
          refText: typeof req.body?.refText === 'string' ? req.body.refText : undefined,
          instruct: typeof req.body?.instruct === 'string' ? req.body.instruct : undefined,
          language: typeof req.body?.language === 'string' ? req.body.language : 'Auto',
        });

        const localCatalog = await buildLocalVoiceCatalog(settings, true);
        const localModels = getAllVoiceOptions(customVoices).filter((v) => v.kind === 'model');
        res.status(201).json({
          profile: created,
          voices: [...localCatalog.voices, ...localModels],
          styles: STYLE_PRESETS,
          apiConfigured: isTtsConfigured(),
          ttsProvider: 'local',
          localTtsModel: settings.localTtsModel,
          localTtsUrl: settings.localTtsUrl,
          localTtsVoice: settings.localTtsVoice,
          localVoicesSource: localCatalog.source,
          localServerKind: localCatalog.serverKind,
          localEngines: localCatalog.engines,
        });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Failed to create VoiceStudio clone profile.',
        });
      }
    });
  });

  // VoiceStudio proxy: design a synthetic voice profile via vd_states
  app.post('/api/voices/voicestudio/design', requireAuth, async (req, res) => {
    if (settings.ttsProvider !== 'local') {
      return res.status(400).json({ error: 'Switch to Local TTS (VoiceStudio) in Settings first.' });
    }
    const { name, vdStates, instruct, language, seed } = req.body ?? {};
    const cleanName = typeof name === 'string' ? name.trim().slice(0, 80) : '';
    if (!cleanName) {
      return res.status(400).json({ error: 'Please provide a name for this designed voice.' });
    }

    try {
      const created = await createVoiceStudioProfile({
        settings,
        name: cleanName,
        kind: 'design',
        vdStates: vdStates && typeof vdStates === 'object' ? (vdStates as Record<string, string>) : undefined,
        instruct: typeof instruct === 'string' ? instruct : undefined,
        language: typeof language === 'string' ? language : 'Auto',
        seed: seed !== undefined && Number.isFinite(Number(seed)) ? Number(seed) : 42,
      });

      const localCatalog = await buildLocalVoiceCatalog(settings, true);
      const localModels = getAllVoiceOptions(customVoices).filter((v) => v.kind === 'model');
      res.status(201).json({
        profile: created,
        voices: [...localCatalog.voices, ...localModels],
        styles: STYLE_PRESETS,
        apiConfigured: isTtsConfigured(),
        ttsProvider: 'local',
        localTtsModel: settings.localTtsModel,
        localTtsUrl: settings.localTtsUrl,
        localTtsVoice: settings.localTtsVoice,
        localVoicesSource: localCatalog.source,
        localServerKind: localCatalog.serverKind,
        localEngines: localCatalog.engines,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to create VoiceStudio designed profile.',
      });
    }
  });

  // VoiceStudio proxy: delete a saved VoiceStudio profile
  app.delete('/api/voices/voicestudio/:id', requireAuth, async (req, res) => {
    const id = req.params.id;
    if (!isSafeLocalVoiceId(id)) {
      return res.status(400).json({ error: 'Invalid VoiceStudio profile ID.' });
    }
    try {
      await deleteVoiceStudioProfile({ settings, profileId: id });
      const localCatalog = await buildLocalVoiceCatalog(settings, true);
      const localModels = getAllVoiceOptions(customVoices).filter((v) => v.kind === 'model');
      res.json({
        deleted: true,
        voices: [...localCatalog.voices, ...localModels],
        styles: STYLE_PRESETS,
        apiConfigured: isTtsConfigured(),
        ttsProvider: 'local',
        localTtsModel: settings.localTtsModel,
        localTtsUrl: settings.localTtsUrl,
        localTtsVoice: settings.localTtsVoice,
        localVoicesSource: localCatalog.source,
        localServerKind: localCatalog.serverKind,
        localEngines: localCatalog.engines,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to delete VoiceStudio profile.',
      });
    }
  });

  // Create a voice clone from uploaded/recorded audio sample using real Gemini analysis
  app.post('/api/voices/clone', requireAuth, (req, res) => {
    voiceSampleUpload.single('sample')(req, res, async (uploadErr) => {
      if (uploadErr) {
        return res.status(400).json({ error: uploadErr.message || 'Voice sample upload failed.' });
      }
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'Please upload or record a reference audio sample.' });
      }
      const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 60) : '';
      if (!name) {
        return res.status(400).json({ error: 'Please provide a name for this cloned voice.' });
      }

      const id = `clone_${crypto.randomBytes(6).toString('hex')}`;
      const ext = path.extname(file.originalname).toLowerCase() || '.wav';
      const safeExt = ['.wav', '.mp3', '.webm', '.m4a', '.ogg', '.flac'].includes(ext) ? ext : '.wav';
      const mimeMap: Record<string, string> = {
        '.wav': 'audio/wav',
        '.mp3': 'audio/mp3',
        '.webm': 'audio/webm',
        '.m4a': 'audio/mp4',
        '.ogg': 'audio/ogg',
        '.flac': 'audio/flac',
      };
      const mimeType = file.mimetype?.startsWith('audio/')
        ? file.mimetype.split(';')[0]
        : mimeMap[safeExt] || 'audio/wav';

      const sampleFileName = `${id}${safeExt}`;
      const samplePath = safeResolve(paths.voicesDir, sampleFileName);
      if (!samplePath) {
        return res.status(400).json({ error: 'Invalid voice sample path.' });
      }

      fs.writeFileSync(samplePath, file.buffer);

      try {
        let transcript = '';
        let baseVoice: BaseVoiceId =
          typeof req.body?.baseVoice === 'string' &&
          ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'].includes(req.body.baseVoice)
            ? (req.body.baseVoice as BaseVoiceId)
            : 'Kore';
        let genderLabel = 'Cloned voice';
        let tone = 'Warm, natural';
        let styleDirective =
          typeof req.body?.styleDirective === 'string' && req.body.styleDirective.trim()
            ? req.body.styleDirective.trim().slice(0, 260)
            : '';
        let pitchOffset = clamp(Number(req.body?.pitchOffset ?? 0), -3, 3);

        // Automatically analyze the uploaded audio sample via Gemini when API key is configured
        if (hasGeminiApiKey()) {
          const analysis = await analyzeVoiceSampleWithGemini({
            audioBuffer: file.buffer,
            mimeType,
          });
          transcript = analysis.transcript;
          if (!req.body?.baseVoice) baseVoice = analysis.baseVoice;
          genderLabel = analysis.genderLabel;
          tone = analysis.tone;
          if (!styleDirective) styleDirective = analysis.styleDirective;
          if (req.body?.pitchOffset === undefined) pitchOffset = analysis.pitchOffset;
        } else if (!styleDirective) {
          styleDirective = 'Natural, warm audiobook narrator matching the uploaded reference voice';
        }

        const record: CustomVoiceRecord = {
          id,
          kind: 'clone',
          name,
          genderLabel,
          tone,
          bestFor:
            typeof req.body?.bestFor === 'string' && req.body.bestFor.trim()
              ? req.body.bestFor.trim().slice(0, 80)
              : 'Personal audiobooks & narration',
          sampleLine:
            transcript.slice(0, 180) ||
            'Every chapter feels closer when heard in a familiar, unhurried voice.',
          baseVoice,
          styleDirective,
          pitchOffset,
          sampleFile: sampleFileName,
          sampleBytes: file.buffer.length,
          sampleMime: mimeType,
          referenceTranscript: transcript || undefined,
          notes:
            typeof req.body?.notes === 'string' && req.body.notes.trim()
              ? req.body.notes.trim().slice(0, 240)
              : undefined,
          createdAt: new Date().toISOString(),
        };

        customVoices.unshift(record);
        persistCustomVoices();
        res.status(201).json({
          voice: toVoiceOption(record),
          voices: getAllVoiceOptions(customVoices),
        });
      } catch (err) {
        const formatted = formatGeminiError(err);
        if (fs.existsSync(samplePath)) fs.unlinkSync(samplePath);
        res.status(formatted.status).json({ error: formatted.message });
      }
    });
  });

  // Upload a custom local voice model file (e.g., Piper .onnx, .safetensors, .pth, .bin)
  app.post('/api/voices/model', requireAuth, (req, res) => {
    voiceModelUpload.single('model')(req, res, (uploadErr) => {
      if (uploadErr) {
        return res.status(400).json({ error: uploadErr.message || 'Model upload failed.' });
      }
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'Please select a voice model file to upload.' });
      }
      const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 60) : '';
      if (!name) {
        return res.status(400).json({ error: 'Please provide a display name for this voice model.' });
      }

      const id = `mdl_${crypto.randomBytes(6).toString('hex')}`;
      const modelDir = safeResolve(paths.modelsDir, id);
      if (!modelDir) {
        return res.status(400).json({ error: 'Invalid model directory path.' });
      }
      fs.mkdirSync(modelDir, { recursive: true });

      const cleanOriginal = path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]+/g, '_');
      const targetPath = safeResolve(modelDir, cleanOriginal);
      if (!targetPath) {
        return res.status(400).json({ error: 'Invalid model filename.' });
      }

      fs.writeFileSync(targetPath, file.buffer);
      const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');

      const baseVoice: BaseVoiceId =
        typeof req.body?.baseVoice === 'string' &&
        ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'].includes(req.body.baseVoice)
          ? (req.body.baseVoice as BaseVoiceId)
          : 'Kore';

      const record: CustomVoiceRecord = {
        id,
        kind: 'model',
        name,
        genderLabel: detectModelFormat(cleanOriginal),
        tone: 'Uploaded local model',
        bestFor:
          typeof req.body?.bestFor === 'string' && req.body.bestFor.trim()
            ? req.body.bestFor.trim().slice(0, 80)
            : 'Self-hosted audiobook narration',
        sampleLine: 'This voice model is stored locally on your Bindery server.',
        baseVoice,
        styleDirective:
          typeof req.body?.styleDirective === 'string' && req.body.styleDirective.trim()
            ? req.body.styleDirective.trim().slice(0, 260)
            : 'Clear, natural, steady audiobook narrator',
        pitchOffset: clamp(Number(req.body?.pitchOffset ?? 0), -3, 3),
        modelFile: cleanOriginal,
        modelFileName: cleanOriginal,
        modelFormat: detectModelFormat(cleanOriginal),
        modelBytes: file.buffer.length,
        modelSha256: sha256,
        notes:
          typeof req.body?.notes === 'string' && req.body.notes.trim()
            ? req.body.notes.trim().slice(0, 240)
            : undefined,
        createdAt: new Date().toISOString(),
      };

      customVoices.unshift(record);
      persistCustomVoices();
      res.status(201).json({
        voice: toVoiceOption(record),
        voices: getAllVoiceOptions(customVoices),
      });
    });
  });

  app.get('/api/voices/:id/sample', requireAuth, (req, res) => {
    const id = req.params.id;
    if (!isSafeId(id)) return res.status(400).end();
    const rec = customVoices.find((c) => c.id === id);
    if (!rec || !rec.sampleFile) return res.status(404).json({ error: 'Sample audio not found.' });
    const filePath = safeResolve(paths.voicesDir, rec.sampleFile);
    if (!filePath || !fs.existsSync(filePath)) return res.status(404).json({ error: 'Sample file missing on disk.' });
    res.setHeader('Content-Type', rec.sampleMime || 'audio/wav');
    fs.createReadStream(filePath).pipe(res);
  });

  app.get('/api/voices/:id/model', requireAuth, (req, res) => {
    const id = req.params.id;
    if (!isSafeId(id)) return res.status(400).end();
    const rec = customVoices.find((c) => c.id === id);
    if (!rec || !rec.modelFile) return res.status(404).json({ error: 'Model file not found.' });
    const filePath = safeResolve(paths.modelsDir, rec.id, rec.modelFile);
    if (!filePath || !fs.existsSync(filePath)) return res.status(404).json({ error: 'Model file missing on disk.' });
    res.setHeader('Content-Disposition', `attachment; filename="${rec.modelFileName || rec.modelFile}"`);
    res.setHeader('Content-Type', 'application/octet-stream');
    fs.createReadStream(filePath).pipe(res);
  });

  app.patch('/api/voices/:id', requireAuth, (req, res) => {
    const id = req.params.id;
    if (!isSafeId(id)) return res.status(400).json({ error: 'Invalid voice ID.' });
    const rec = customVoices.find((c) => c.id === id);
    if (!rec) return res.status(404).json({ error: 'Custom voice not found.' });

    const { name, tone, styleDirective, baseVoice, pitchOffset, notes } = req.body ?? {};
    if (typeof name === 'string' && name.trim()) rec.name = name.trim().slice(0, 60);
    if (typeof tone === 'string' && tone.trim()) rec.tone = tone.trim().slice(0, 80);
    if (typeof styleDirective === 'string') rec.styleDirective = styleDirective.trim().slice(0, 260);
    if (
      typeof baseVoice === 'string' &&
      ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'].includes(baseVoice)
    ) {
      rec.baseVoice = baseVoice as BaseVoiceId;
    }
    if (pitchOffset !== undefined) rec.pitchOffset = clamp(Number(pitchOffset), -3, 3);
    if (typeof notes === 'string') rec.notes = notes.trim().slice(0, 240);

    persistCustomVoices();
    res.json({ voice: toVoiceOption(rec), voices: getAllVoiceOptions(customVoices) });
  });

  app.delete('/api/voices/:id', requireAuth, (req, res) => {
    const id = req.params.id;
    if (!isSafeId(id)) return res.status(400).json({ error: 'Invalid voice ID.' });
    const idx = customVoices.findIndex((c) => c.id === id);
    if (idx === -1) return res.status(404).json({ error: 'Custom voice not found.' });

    const rec = customVoices[idx];
    if (rec.sampleFile) {
      const samplePath = safeResolve(paths.voicesDir, rec.sampleFile);
      if (samplePath && fs.existsSync(samplePath)) fs.unlinkSync(samplePath);
    }
    if (rec.kind === 'model') {
      const modelDir = safeResolve(paths.modelsDir, rec.id);
      if (modelDir && fs.existsSync(modelDir)) fs.rmSync(modelDir, { recursive: true, force: true });
    }

    customVoices.splice(idx, 1);
    persistCustomVoices();
    res.json({ deleted: true, voices: getAllVoiceOptions(customVoices) });
  });

  // ---------- Books & Conversions ----------
  app.post('/api/books/upload', requireAuth, (req, res) => {
    makeBookUploader().array('files', settings.maxBatchFiles)(req, res, async (uploadErr) => {
      if (uploadErr) {
        return res.status(400).json({ error: uploadErr.message || 'File upload failed.' });
      }
      const files = (req.files as Express.Multer.File[]) || [];
      if (files.length === 0) {
        return res.status(400).json({ error: 'Please select at least one .epub or .txt file.' });
      }

      const voice =
        typeof req.body?.voice === 'string' && isKnownVoice(req.body.voice)
          ? req.body.voice
          : settings.defaultVoice;
      const style =
        typeof req.body?.style === 'string' && isValidStyle(req.body.style)
          ? req.body.style
          : settings.defaultStyle;
      const speed = clamp(Number(req.body?.speed ?? settings.defaultSpeed), 0.6, 1.8);
      const pitch = clamp(Number(req.body?.pitch ?? settings.defaultPitch), -6, 6);
      const autoConvert = req.body?.autoConvert === 'true';

      const created: Book[] = [];
      const errors: { fileName: string; error: string }[] = [];

      for (const file of files) {
        try {
          const book = await createBookFromBuffer({
            buffer: file.buffer,
            originalName: file.originalname,
            voice,
            style,
            speed,
            pitch,
          });
          created.push(book);
          if (autoConvert) {
            for (const ch of book.chapters) {
              enqueueChapterJob({ book, chapterIndex: ch.index, voice, style, speed, pitch });
            }
          }
        } catch (err) {
          errors.push({
            fileName: file.originalname,
            error: err instanceof Error ? err.message : 'Failed to parse file.',
          });
        }
      }

      if (autoConvert && created.length > 0) {
        persistState();
        broadcastSnapshot();
        void processQueue();
      }

      res.status(created.length > 0 ? 201 : 400).json({ created, errors });
    });
  });

  app.post('/api/books/sample', requireAuth, async (req, res) => {
    try {
      const variant = req.body?.variant === 'essay' ? 'essay' : 'voyage';
      const { buffer, fileName } = await buildSampleEpubBuffer(variant);
      const fallbackCover =
        variant === 'voyage'
          ? '/src/assets/images/cover_classic_voyage_1798337619251.jpg'
          : '/src/assets/images/cover_modern_essay_1798337620030.jpg';
      const book = await createBookFromBuffer({
        buffer,
        originalName: fileName,
        voice: variant === 'voyage' ? 'Charon' : 'Kore',
        style: variant === 'voyage' ? 'expressive' : 'calm',
        fallbackCover,
      });
      res.status(201).json({ book });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to create sample EPUB.',
      });
    }
  });

  app.patch('/api/books/:id', requireAuth, (req, res) => {
    const id = req.params.id;
    if (!isSafeId(id)) return res.status(400).json({ error: 'Invalid book ID.' });
    const book = findBook(id);
    if (!book) return res.status(404).json({ error: 'Book not found.' });

    const { title, author, voice, style, speed, pitch } = req.body ?? {};
    if (typeof title === 'string' && title.trim()) book.title = title.trim().slice(0, 200);
    if (typeof author === 'string' && author.trim()) book.author = author.trim().slice(0, 120);
    if (typeof voice === 'string' && isKnownVoice(voice)) book.voice = voice;
    if (typeof style === 'string' && isValidStyle(style)) book.style = style;
    if (speed !== undefined) book.speed = clamp(Number(speed), 0.6, 1.8);
    if (pitch !== undefined) book.pitch = clamp(Number(pitch), -6, 6);
    book.updatedAt = new Date().toISOString();

    persistState();
    broadcastSnapshot();
    res.json({ book });
  });

  app.delete('/api/books/:id', requireAuth, (req, res) => {
    const id = req.params.id;
    if (!isSafeId(id)) return res.status(400).json({ error: 'Invalid book ID.' });
    const index = books.findIndex((b) => b.id === id);
    if (index === -1) return res.status(404).json({ error: 'Book not found.' });

    books.splice(index, 1);
    queueState.jobs = queueState.jobs.filter((j) => j.bookId !== id);

    const bookAudioDir = safeResolve(paths.audioDir, id);
    if (bookAudioDir && fs.existsSync(bookAudioDir)) {
      fs.rmSync(bookAudioDir, { recursive: true, force: true });
    }
    for (const ext of ['.epub', '.txt']) {
      const epubFile = safeResolve(paths.epubsDir, `${id}${ext}`);
      if (epubFile && fs.existsSync(epubFile)) fs.unlinkSync(epubFile);
    }
    for (const ext of ['jpg', 'png', 'webp']) {
      const coverFile = safeResolve(paths.coversDir, `${id}.${ext}`);
      if (coverFile && fs.existsSync(coverFile)) fs.unlinkSync(coverFile);
    }

    persistState();
    broadcastSnapshot();
    res.json({ deleted: true });
  });

  // Covers intentionally check auth? Keep open only to valid ID or use authenticated fetch; keeping public by random unguessable ID lets <img> tags cache effortlessly in PWA service worker
  app.get('/api/books/:id/cover', (req, res) => {
    const id = req.params.id;
    if (!isSafeId(id)) return res.status(400).end();
    for (const [ext, mime] of [
      ['jpg', 'image/jpeg'],
      ['png', 'image/png'],
      ['webp', 'image/webp'],
    ] as const) {
      const filePath = safeResolve(paths.coversDir, `${id}.${ext}`);
      if (filePath && fs.existsSync(filePath)) {
        res.setHeader('Content-Type', mime);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return fs.createReadStream(filePath).pipe(res);
      }
    }
    res.status(404).end();
  });

  app.post('/api/books/:id/convert', requireAuth, (req, res) => {
    const id = req.params.id;
    if (!isSafeId(id)) return res.status(400).json({ error: 'Invalid book ID.' });
    const book = findBook(id);
    if (!book) return res.status(404).json({ error: 'Book not found.' });

    const { voice, style, speed, pitch, chapterIndices, onlyPending } = req.body ?? {};
    const safeVoice = typeof voice === 'string' && isKnownVoice(voice) ? voice : book.voice;
    const safeStyle = typeof style === 'string' && isValidStyle(style) ? style : book.style;
    const safeSpeed = speed !== undefined ? clamp(Number(speed), 0.6, 1.8) : book.speed;
    const safePitch = pitch !== undefined ? clamp(Number(pitch), -6, 6) : book.pitch;

    book.voice = safeVoice;
    book.style = safeStyle;
    book.speed = safeSpeed;
    book.pitch = safePitch;
    book.updatedAt = new Date().toISOString();

    const targets = Array.isArray(chapterIndices)
      ? book.chapters.filter((c) => chapterIndices.includes(c.index))
      : onlyPending
      ? book.chapters.filter((c) => c.status !== 'ready')
      : book.chapters;

    const jobs = targets.map((ch) =>
      enqueueChapterJob({
        book,
        chapterIndex: ch.index,
        voice: safeVoice,
        style: safeStyle,
        speed: safeSpeed,
        pitch: safePitch,
      }),
    );

    persistState();
    broadcastSnapshot();
    void processQueue();

    res.json({ enqueued: jobs.length, jobs });
  });

  app.post('/api/jobs/batch', requireAuth, (req, res) => {
    const { bookIds, voice, style, speed, pitch } = req.body ?? {};
    if (!Array.isArray(bookIds) || bookIds.length === 0) {
      return res.status(400).json({ error: 'Select at least one book to convert.' });
    }

    let count = 0;
    for (const bookId of bookIds) {
      if (typeof bookId !== 'string' || !isSafeId(bookId)) continue;
      const book = findBook(bookId);
      if (!book) continue;
      const safeVoice = typeof voice === 'string' && isKnownVoice(voice) ? voice : book.voice;
      const safeStyle = typeof style === 'string' && isValidStyle(style) ? style : book.style;
      const safeSpeed = speed !== undefined ? clamp(Number(speed), 0.6, 1.8) : book.speed;
      const safePitch = pitch !== undefined ? clamp(Number(pitch), -6, 6) : book.pitch;

      for (const ch of book.chapters) {
        if (ch.status !== 'ready') {
          enqueueChapterJob({
            book,
            chapterIndex: ch.index,
            voice: safeVoice,
            style: safeStyle,
            speed: safeSpeed,
            pitch: safePitch,
          });
          count++;
        }
      }
    }

    persistState();
    broadcastSnapshot();
    void processQueue();
    res.json({ enqueued: count });
  });

  app.post('/api/jobs/pause', requireAuth, (_req, res) => {
    queueState.paused = true;
    persistState();
    broadcastSnapshot();
    res.json({ paused: true });
  });

  app.post('/api/jobs/resume', requireAuth, (_req, res) => {
    queueState.paused = false;
    persistState();
    broadcastSnapshot();
    void processQueue();
    res.json({ paused: false });
  });

  app.post('/api/jobs/clear', requireAuth, (_req, res) => {
    queueState.jobs = queueState.jobs.filter((j) => j.status === 'queued' || j.status === 'running');
    persistState();
    broadcastSnapshot();
    res.json({ cleared: true });
  });

  app.post('/api/jobs/:jobId/retry', requireAuth, (req, res) => {
    const job = queueState.jobs.find((j) => j.id === req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Job not found.' });
    job.status = 'queued';
    job.error = undefined;
    job.progress = 0;
    job.updatedAt = new Date().toISOString();
    const book = findBook(job.bookId);
    const ch = book?.chapters[job.chapterIndex];
    if (ch) {
      ch.status = 'queued';
      ch.error = undefined;
    }
    persistState();
    broadcastSnapshot();
    void processQueue();
    res.json({ job });
  });

  app.delete('/api/jobs/:jobId', requireAuth, (req, res) => {
    const idx = queueState.jobs.findIndex((j) => j.id === req.params.jobId);
    if (idx === -1) return res.status(404).json({ error: 'Job not found.' });
    const job = queueState.jobs[idx];
    if (job.status === 'running') {
      return res.status(409).json({ error: 'Cannot remove a chapter while it is actively generating.' });
    }
    queueState.jobs.splice(idx, 1);
    const book = findBook(job.bookId);
    const ch = book?.chapters[job.chapterIndex];
    if (ch && ch.status === 'queued') {
      ch.status = ch.audioFile ? 'ready' : 'pending';
    }
    persistState();
    broadcastSnapshot();
    res.json({ deleted: true });
  });

  // On-the-fly streaming TTS endpoint
  app.post('/api/books/:id/chapters/:chapterIndex/stream', requireAuth, async (req, res) => {
    const id = req.params.id;
    const chapterIndex = Number(req.params.chapterIndex);
    if (!isSafeId(id) || !Number.isInteger(chapterIndex) || chapterIndex < 0) {
      return res.status(400).json({ error: 'Invalid book or chapter reference.' });
    }
    const book = findBook(id);
    const chapter = book?.chapters[chapterIndex];
    if (!book || !chapter) {
      return res.status(404).json({ error: 'Chapter not found.' });
    }

    const { voice, style, speed, pitch } = req.body ?? {};
    const selectedVoice = typeof voice === 'string' && isKnownVoice(voice) ? voice : book.voice;
    const safeStyle = typeof style === 'string' && isValidStyle(style) ? style : book.style;
    const safeSpeed = speed !== undefined ? clamp(Number(speed), 0.6, 1.8) : book.speed;
    const safePitch = pitch !== undefined ? clamp(Number(pitch), -6, 6) : book.pitch;

    const provider = settings.ttsProvider;
    if (provider === 'local') {
      const urlCheck = validateLocalTtsUrl(settings.localTtsUrl);
      if (!urlCheck.ok) {
        return res.status(503).json({ error: urlCheck.error });
      }
    } else if (!hasGeminiApiKey()) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY is not configured. Add it in Settings > Secrets, your Docker environment, or switch to a local TTS server in Settings.',
      });
    }

    const preCheck = checkSoftLimits(settings, provider);
    if (!preCheck.allowed) {
      return res.status(429).json({ error: preCheck.reason });
    }

    const resolved = resolveVoiceForSynthesis(selectedVoice, customVoices, safePitch);
    const chunks = splitTextIntoChunks(chapter.text, provider === 'local' ? 1800 : 2400);
    const abortController = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) abortController.abort();
    });

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Sample-Rate', '24000');
    res.setHeader('X-Channels', '1');
    res.setHeader('X-Bit-Depth', '16');
    res.setHeader('Cache-Control', 'no-store');
    res.flushHeaders();

    chapter.status = 'generating';
    chapter.error = undefined;
    chapter.updatedAt = new Date().toISOString();
    broadcastSnapshot();

    const collectedPcm: Buffer[] = [];
    try {
      for (let i = 0; i < chunks.length; i++) {
        if (abortController.signal.aborted) break;
        const limitCheck = checkSoftLimits(settings, provider);
        if (!limitCheck.allowed) {
          throw new Error(limitCheck.reason);
        }

        let pcm: Buffer;
        if (provider === 'local') {
          pcm = await streamWithLocalTts({
            text: chunks[i],
            voice: selectedVoice,
            speed: safeSpeed,
            settings,
            signal: abortController.signal,
            onChunk: (buf) => {
              if (!abortController.signal.aborted && !res.writableEnded) res.write(buf);
            },
          });
        } else {
          pcm = await streamTextToPcm({
            text: chunks[i],
            voice: resolved.baseVoice,
            language: resolved.language,
            style: safeStyle,
            speed: safeSpeed,
            pitch: resolved.effectivePitch,
            extraStyleDirective: resolved.extraStyleDirective,
            signal: abortController.signal,
            onChunk: (buf) => {
              if (!abortController.signal.aborted && !res.writableEnded) res.write(buf);
            },
          });
        }
        recordTtsRequest({
          provider,
          characters: chunks[i].length,
          audioSeconds: computeWavDurationSeconds(pcm.length),
        });
        collectedPcm.push(pcm);
        if (i < chunks.length - 1 && !abortController.signal.aborted) {
          const silence = Buffer.alloc(24000 * 2 * 0.25);
          collectedPcm.push(silence);
          if (!res.writableEnded) res.write(silence);
        }
      }

      if (!abortController.signal.aborted && collectedPcm.length > 0) {
        const fullPcm = Buffer.concat(collectedPcm);
        const bookAudioDir = ensureBookAudioDir(book.id);
        if (bookAudioDir) {
          const fileName = `chapter-${String(chapterIndex + 1).padStart(3, '0')}.m4b`;
          const outputPath = safeResolve(bookAudioDir, fileName);
          if (outputPath) {
            const coverPath = findBookCoverPath(paths.coversDir, book.id);
            const { bytes } = await encodePcmToM4b({
              pcmBuffer: fullPcm,
              outputPath,
              title: chapter.title,
              artist: book.author,
              album: book.title,
              trackNumber: chapterIndex + 1,
              totalTracks: book.chapters.length,
              coverPath,
            });
            const legacyWavPath = safeResolve(bookAudioDir, `chapter-${String(chapterIndex + 1).padStart(3, '0')}.wav`);
            if (legacyWavPath && fs.existsSync(legacyWavPath)) {
              try {
                fs.unlinkSync(legacyWavPath);
              } catch {
                // Ignore cleanup errors
              }
            }
            chapter.status = 'ready';
            chapter.audioFile = fileName;
            chapter.audioBytes = bytes;
            chapter.durationSeconds = computeWavDurationSeconds(fullPcm.length);
            chapter.voice = selectedVoice;
            chapter.style = safeStyle;
            chapter.speed = safeSpeed;
            chapter.pitch = safePitch;
            chapter.updatedAt = new Date().toISOString();
            book.updatedAt = new Date().toISOString();
          }
        }
      } else if (chapter.status === 'generating') {
        chapter.status = chapter.audioFile ? 'ready' : 'pending';
      }
      persistState();
      broadcastSnapshot();
      maybeAutoSyncBookToAudiobookshelf(book);
      if (!res.writableEnded) res.end();
    } catch (err) {
      const formatted = formatGeminiError(err);
      if (formatted.isRateLimit && provider === 'gemini') {
        recordRateLimitHit({
          retryAfterMs: parseRetryAfterMs(err),
          message: formatted.message,
        });
      }
      chapter.status = chapter.audioFile ? 'ready' : 'error';
      chapter.error = formatted.message;
      persistState();
      broadcastSnapshot();
      if (!res.headersSent) {
        res.status(formatted.status).json({ error: formatted.message });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.get('/api/books/:id/chapters/:chapterIndex/audio', requireAuth, async (req: Request, res: Response) => {
    const id = req.params.id;
    const chapterIndex = Number(req.params.chapterIndex);
    if (!isSafeId(id) || !Number.isInteger(chapterIndex) || chapterIndex < 0) {
      return res.status(400).json({ error: 'Invalid book or chapter reference.' });
    }
    const book = findBook(id);
    const chapter = book?.chapters[chapterIndex];
    if (!book || !chapter || !chapter.audioFile) {
      return res.status(404).json({ error: 'Audio not generated for this chapter yet.' });
    }

    let filePath = safeResolve(paths.audioDir, id, chapter.audioFile);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Audio file missing on disk.' });
    }

    const isDownload = req.query.download === '1';
    let currentFileName = chapter.audioFile;
    if (isDownload && path.extname(currentFileName).toLowerCase() === '.wav') {
      const m4bName = `chapter-${String(chapterIndex + 1).padStart(3, '0')}.m4b`;
      const m4bPath = safeResolve(paths.audioDir, id, m4bName);
      if (m4bPath) {
        try {
          const coverPath = findBookCoverPath(paths.coversDir, book.id);
          const { bytes } = await convertAudioFileToM4b({
            inputPath: filePath,
            outputPath: m4bPath,
            title: chapter.title,
            artist: book.author,
            album: book.title,
            trackNumber: chapterIndex + 1,
            totalTracks: book.chapters.length,
            coverPath,
          });
          try {
            fs.unlinkSync(filePath);
          } catch {
            // Ignore cleanup errors
          }
          chapter.audioFile = m4bName;
          chapter.audioBytes = bytes;
          chapter.updatedAt = new Date().toISOString();
          currentFileName = m4bName;
          filePath = m4bPath;
          persistState();
          broadcastSnapshot();
        } catch (err) {
          return res.status(500).json({
            error: err instanceof Error ? err.message : 'Failed to convert chapter to M4B.',
          });
        }
      }
    }

    const mimeType = getAudioMimeType(currentFileName);
    const downloadSlug = book.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'audiobook';
    const downloadExt = path.extname(currentFileName).toLowerCase() || '.m4b';
    const disposition = isDownload ? 'attachment' : 'inline';
    const dispositionHeader = `${disposition}; filename="${downloadSlug}-ch${chapterIndex + 1}${downloadExt}"`;

    const stat = fs.statSync(filePath);
    const fileSize = stat.size;
    const range = req.headers.range;

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
      if (Number.isNaN(start) || start >= fileSize || end >= fileSize || start > end) {
        return res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': mimeType,
        'Content-Disposition': dispositionHeader,
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Accept-Ranges': 'bytes',
        'Content-Type': mimeType,
        'Content-Disposition': dispositionHeader,
        'Cache-Control': 'private, max-age=3600',
      });
      fs.createReadStream(filePath).pipe(res);
    }
  });

  app.get('/api/books/:id/export', requireAuth, async (req, res) => {
    const id = req.params.id;
    if (!isSafeId(id)) return res.status(400).json({ error: 'Invalid book ID.' });
    const book = findBook(id);
    if (!book) return res.status(404).json({ error: 'Book not found.' });

    let cleanupMerged: (() => void) | null = null;
    try {
      const { outputPath, fileName, cleanup } = await buildMergedM4bForBook(book);
      cleanupMerged = cleanup;

      const stat = fs.statSync(outputPath);
      res.setHeader('Content-Type', 'audio/mp4');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('Content-Length', String(stat.size));

      const stream = fs.createReadStream(outputPath);
      stream.on('close', () => cleanup());
      stream.on('error', () => {
        cleanup();
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      res.on('close', () => cleanup());
      stream.pipe(res);
    } catch (err) {
      cleanupMerged?.();
      const msg = err instanceof Error ? err.message : 'Failed to export M4B audiobook.';
      const status = msg.includes('No generated chapters') ? 400 : msg.includes('missing on disk') ? 404 : 500;
      res.status(status).json({ error: msg });
    }
  });

  app.post('/api/books/:id/audiobookshelf', requireAuth, async (req, res) => {
    const id = req.params.id;
    if (!isSafeId(id)) return res.status(400).json({ error: 'Invalid book ID.' });
    const book = findBook(id);
    if (!book) return res.status(404).json({ error: 'Book not found.' });
    if (!isAudiobookshelfReady(settings)) {
      return res.status(400).json({
        error: 'Audiobookshelf is not configured. Set the server URL, library, folder, and AUDIOBOOKSHELF_API_KEY in Settings.',
      });
    }
    if (absUploadInFlight.has(book.id)) {
      return res.status(409).json({ error: 'This audiobook is already being uploaded to Audiobookshelf.' });
    }
    if (!book.chapters.some((ch) => ch.audioFile)) {
      return res.status(400).json({ error: 'Convert at least one chapter before sending to Audiobookshelf.' });
    }

    try {
      const { scanned } = await pushBookToAudiobookshelf(book);
      res.json({ ok: true, book, scanned });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to upload audiobook to Audiobookshelf.',
      });
    }
  });

  // ---------- Usage & Local TTS Diagnostics ----------
  app.get('/api/usage', requireAuth, (_req, res) => {
    res.json({
      usage: getUsageSnapshot(),
      ttsProvider: settings.ttsProvider,
      dailyRequestLimit: settings.dailyRequestLimit,
      rpmLimit: settings.rpmLimit,
      pauseOnSoftLimit: settings.pauseOnSoftLimit,
    });
  });

  app.post('/api/usage/reset', requireAdmin, (_req, res) => {
    const usage = resetTodayUsage();
    res.json({ usage });
  });

  app.post('/api/settings/test-local-tts', requireAdmin, async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : settings.localTtsUrl;
    let apiKeyOverride: string | undefined;
    let pinOverride: string | undefined;
    if (typeof req.body?.apiKey === 'string' && req.body.apiKey.trim()) {
      const checked = sanitizeSecretInput(req.body.apiKey, 'Local TTS API key', 512);
      if (!checked.ok) return res.status(400).json({ ok: false, message: checked.error });
      apiKeyOverride = checked.value;
    }
    if (typeof req.body?.pin === 'string' && req.body.pin.trim()) {
      const checked = sanitizeSecretInput(req.body.pin, 'Local TTS PIN', 64);
      if (!checked.ok) return res.status(400).json({ ok: false, message: checked.error });
      pinOverride = checked.value;
    }
    const result = await testLocalTtsConnection(rawUrl, {
      apiKey: apiKeyOverride,
      pin: pinOverride,
    });
    res.json(result);
  });

  app.post('/api/settings/test-audiobookshelf', requireAdmin, async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : settings.audiobookshelfUrl;
    let apiKeyOverride: string | undefined;
    if (typeof req.body?.apiKey === 'string' && req.body.apiKey.trim()) {
      const checked = sanitizeSecretInput(req.body.apiKey, 'Audiobookshelf API key', 512);
      if (!checked.ok) return res.status(400).json({ ok: false, message: checked.error });
      apiKeyOverride = checked.value;
    }
    const result = await testAudiobookshelfConnection(rawUrl, apiKeyOverride);
    res.json(result);
  });

  // ---------- Admin Settings & DATA_DIR Management ----------
  app.get('/api/settings', requireAdmin, (_req, res) => {
    res.json({
      settings,
      storage: computeStorageStats(settings.dataDir),
      apiConfigured: hasGeminiApiKey(),
      localTtsApiKeyConfigured: hasLocalTtsApiKey(),
      audiobookshelfApiKeyConfigured: hasAudiobookshelfApiKey(),
      secretStatus: getSecretStatus(),
      usage: getUsageSnapshot(),
    });
  });

  app.patch('/api/settings', requireAdmin, (req, res) => {
    const {
      dataDir,
      migrateData,
      maxUploadMb,
      maxBatchFiles,
      defaultVoice,
      defaultStyle,
      defaultSpeed,
      defaultPitch,
      autoCacheOffline,
      ttsProvider,
      localTtsUrl,
      localTtsModel,
      localTtsVoice,
      dailyRequestLimit,
      rpmLimit,
      pauseOnSoftLimit,
      audiobookshelfEnabled,
      audiobookshelfUrl,
      audiobookshelfLibraryId,
      audiobookshelfFolderId,
      audiobookshelfScanAfterUpload,
      audiobookshelfApiKey,
      clearAudiobookshelfApiKey,
      localTtsApiKey,
      clearLocalTtsApiKey,
      localTtsPin,
      clearLocalTtsPin,
    } = req.body ?? {};

    if (typeof dataDir === 'string' && dataDir.trim()) {
      const check = validateDataDir(dataDir);
      if (!check.ok) {
        return res.status(400).json({ error: check.error });
      }
      if (check.resolved !== settings.dataDir) {
        if (workerActive) {
          return res.status(409).json({
            error: 'Pause the conversion queue and wait for the current chapter to finish before moving DATA_DIR.',
          });
        }
        try {
          if (migrateData) {
            copyDirectoryRecursive(settings.dataDir, check.resolved);
          }
          settings.dataDir = check.resolved;
          saveSettings(settings);
          reloadDataStore();
          broadcastSnapshot();
        } catch (err) {
          return res.status(500).json({
            error: `Failed to switch DATA_DIR: ${err instanceof Error ? err.message : 'unexpected error'}`,
          });
        }
      }
    }

    let invalidateLocalCache = false;
    if (localTtsUrl !== undefined) {
      const rawUrl = typeof localTtsUrl === 'string' ? localTtsUrl.trim() : '';
      if (rawUrl) {
        const urlCheck = validateLocalTtsUrl(rawUrl);
        if (!urlCheck.ok) {
          return res.status(400).json({ error: urlCheck.error });
        }
        if (settings.localTtsUrl !== urlCheck.baseUrl) invalidateLocalCache = true;
        settings.localTtsUrl = urlCheck.baseUrl;
      } else {
        if (settings.localTtsUrl !== '') invalidateLocalCache = true;
        settings.localTtsUrl = '';
      }
    }

    if (ttsProvider === 'local' || ttsProvider === 'gemini') {
      if (settings.ttsProvider !== ttsProvider) invalidateLocalCache = true;
      settings.ttsProvider = ttsProvider;
    }
    if (typeof localTtsModel === 'string' && localTtsModel.trim()) {
      const nextModel = localTtsModel.trim().slice(0, 120);
      if (settings.localTtsModel !== nextModel) invalidateLocalCache = true;
      settings.localTtsModel = nextModel;
    }
    if (typeof localTtsVoice === 'string' && localTtsVoice.trim()) {
      const nextVoice = localTtsVoice.trim().slice(0, 120);
      if (!isSafeLocalVoiceId(nextVoice)) {
        return res.status(400).json({ error: 'Invalid local voice ID format.' });
      }
      settings.localTtsVoice = nextVoice;
    }
    if (invalidateLocalCache) invalidateLocalVoicesCache();
    if (dailyRequestLimit !== undefined) {
      settings.dailyRequestLimit = Math.round(clamp(Number(dailyRequestLimit), 0, 100000));
    }
    if (rpmLimit !== undefined) {
      settings.rpmLimit = Math.round(clamp(Number(rpmLimit), 0, 1000));
    }
    if (pauseOnSoftLimit !== undefined) {
      settings.pauseOnSoftLimit = Boolean(pauseOnSoftLimit);
    }

    if (maxUploadMb !== undefined) settings.maxUploadMb = Math.round(clamp(Number(maxUploadMb), 5, 500));
    if (maxBatchFiles !== undefined) settings.maxBatchFiles = Math.round(clamp(Number(maxBatchFiles), 1, 50));
    if (typeof defaultVoice === 'string' && isKnownVoice(defaultVoice)) settings.defaultVoice = defaultVoice;
    if (typeof defaultStyle === 'string' && isValidStyle(defaultStyle)) settings.defaultStyle = defaultStyle;
    if (defaultSpeed !== undefined) settings.defaultSpeed = clamp(Number(defaultSpeed), 0.6, 1.8);
    if (defaultPitch !== undefined) settings.defaultPitch = clamp(Number(defaultPitch), -6, 6);
    if (autoCacheOffline !== undefined) settings.autoCacheOffline = Boolean(autoCacheOffline);

    if (audiobookshelfUrl !== undefined) {
      const rawAbsUrl = typeof audiobookshelfUrl === 'string' ? audiobookshelfUrl.trim() : '';
      if (rawAbsUrl) {
        const absCheck = validateAudiobookshelfUrl(rawAbsUrl);
        if (!absCheck.ok) {
          return res.status(400).json({ error: absCheck.error });
        }
        settings.audiobookshelfUrl = absCheck.baseUrl;
      } else {
        settings.audiobookshelfUrl = '';
      }
    }
    if (audiobookshelfLibraryId !== undefined) {
      const libId = typeof audiobookshelfLibraryId === 'string' ? audiobookshelfLibraryId.trim() : '';
      if (libId && !isSafeAbsId(libId)) {
        return res.status(400).json({ error: 'Invalid Audiobookshelf library ID.' });
      }
      settings.audiobookshelfLibraryId = libId;
    }
    if (audiobookshelfFolderId !== undefined) {
      const folderId = typeof audiobookshelfFolderId === 'string' ? audiobookshelfFolderId.trim() : '';
      if (folderId && !isSafeAbsId(folderId)) {
        return res.status(400).json({ error: 'Invalid Audiobookshelf folder ID.' });
      }
      settings.audiobookshelfFolderId = folderId;
    }
    if (audiobookshelfEnabled !== undefined) {
      settings.audiobookshelfEnabled = Boolean(audiobookshelfEnabled);
    }
    if (audiobookshelfScanAfterUpload !== undefined) {
      settings.audiobookshelfScanAfterUpload = Boolean(audiobookshelfScanAfterUpload);
    }

    const secretUpdate = updateStoredSecrets({
      audiobookshelfApiKey: typeof audiobookshelfApiKey === 'string' ? audiobookshelfApiKey : undefined,
      clearAudiobookshelfApiKey: Boolean(clearAudiobookshelfApiKey),
      localTtsApiKey: typeof localTtsApiKey === 'string' ? localTtsApiKey : undefined,
      clearLocalTtsApiKey: Boolean(clearLocalTtsApiKey),
      localTtsPin: typeof localTtsPin === 'string' ? localTtsPin : undefined,
      clearLocalTtsPin: Boolean(clearLocalTtsPin),
    });
    if (!secretUpdate.ok) {
      return res.status(400).json({ error: secretUpdate.error });
    }
    if (secretUpdate.changedLocal) {
      invalidateLocalVoicesCache();
    }

    settings = saveSettings(settings);
    broadcastSnapshot();
    res.json({
      settings,
      storage: computeStorageStats(settings.dataDir),
      apiConfigured: hasGeminiApiKey(),
      localTtsApiKeyConfigured: hasLocalTtsApiKey(),
      audiobookshelfApiKeyConfigured: hasAudiobookshelfApiKey(),
      secretStatus: getSecretStatus(),
      usage: getUsageSnapshot(),
    });
  });

  // ---------- Admin User Management ----------
  app.get('/api/users', requireAdmin, (_req, res) => {
    res.json({
      users: listPublicUsers(),
      envAdminEnabled: getEnvAdminConfig().enabled,
      envAdminUsername: getEnvAdminConfig().enabled ? getEnvAdminConfig().username : null,
    });
  });

  app.post('/api/users', requireAdmin, (req, res) => {
    const { username, displayName, password, role } = req.body ?? {};
    const result = createManagedUser({
      username: typeof username === 'string' ? username : '',
      displayName: typeof displayName === 'string' ? displayName : '',
      password: typeof password === 'string' ? password : '',
      role: role === 'admin' ? 'admin' : 'listener',
    });
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.status(201).json({ user: result.user, users: listPublicUsers() });
  });

  app.patch('/api/users/:id', requireAdmin, (req, res) => {
    const { displayName, role, password } = req.body ?? {};
    const result = updateManagedUser(req.params.id, {
      displayName: typeof displayName === 'string' ? displayName : undefined,
      role: role === 'admin' || role === 'listener' ? (role as UserRole) : undefined,
      password: typeof password === 'string' ? password : undefined,
    });
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.json({ user: result.user, users: listPublicUsers() });
  });

  app.delete('/api/users/:id', requireAdmin, (req, res) => {
    const actor = (req as Request & { authUser?: AuthUser }).authUser;
    const result = deleteManagedUser(req.params.id, actor?.id || '');
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.json({ deleted: true, users: listPublicUsers() });
  });

  // Expose real Docker deployment files for Self-Host view
  app.get('/api/docker-files', requireAuth, (_req, res) => {
    const readSafe = (name: string) => {
      const target = safeResolve(process.cwd(), name);
      if (target && fs.existsSync(target)) {
        return fs.readFileSync(target, 'utf8');
      }
      return '';
    };
    res.json({
      dockerfile: readSafe('Dockerfile'),
      compose: readSafe('docker-compose.yml'),
      dockerignore: readSafe('.dockerignore'),
      envExample: readSafe('.env.example'),
    });
  });

  // Serve Vite in dev or built SPA in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    // Vite 8's /@vite/client still opens a WebSocket to port 24678 even when
    // hmr and ws are false, so serve a WebSocket-free stub that preserves CSS
    // style injection and module helpers.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
const noop = () => {};
export function createHotContext() {
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    invalidate: noop,
    decline: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.all('/api/*', (_req, res) => {
      res.status(404).json({ error: 'API endpoint not found.' });
    });
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Bindery running on http://0.0.0.0:${PORT} (DATA_DIR: ${settings.dataDir})`);
    if (queueState.jobs.some((j) => j.status === 'queued') && !queueState.paused) {
      void processQueue();
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start Bindery server:', err);
  process.exit(1);
});
