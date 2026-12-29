import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { AppSettings, NarrationStyleId, StorageStats } from '../src/types.ts';

export const CONFIG_DIR = path.resolve(process.cwd(), process.env.CONFIG_DIR || 'config');
export const SETTINGS_FILE = path.join(CONFIG_DIR, 'settings.json');

fs.mkdirSync(CONFIG_DIR, { recursive: true });

const DEFAULT_DATA_DIR = path.resolve(process.cwd(), process.env.DATA_DIR || 'data');

const FORBIDDEN_SYSTEM_PREFIXES = [
  '/',
  '/etc',
  '/proc',
  '/sys',
  '/dev',
  '/bin',
  '/sbin',
  '/usr',
  '/lib',
  '/lib64',
  '/boot',
  '/root',
];

function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmp = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function loadSettings(): AppSettings {
  const fallback: AppSettings = {
    dataDir: DEFAULT_DATA_DIR,
    maxUploadMb: 50,
    maxBatchFiles: 20,
    defaultVoice: 'Kore',
    defaultStyle: 'natural',
    defaultSpeed: 1.0,
    defaultPitch: 0,
    autoCacheOffline: false,
    ttsProvider: 'gemini',
    localTtsUrl: '',
    localTtsModel: 'kokoro',
    localTtsVoice: 'af_heart',
    dailyRequestLimit: 0,
    rpmLimit: 0,
    pauseOnSoftLimit: true,
    audiobookshelfEnabled: false,
    audiobookshelfUrl: '',
    audiobookshelfLibraryId: '',
    audiobookshelfFolderId: '',
    audiobookshelfScanAfterUpload: true,
    updatedAt: new Date().toISOString(),
  };

  try {
    if (!fs.existsSync(SETTINGS_FILE)) {
      return fallback;
    }
    const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) as Partial<AppSettings>;
    return {
      ...fallback,
      ...raw,
      dataDir:
        typeof raw.dataDir === 'string' && raw.dataDir.trim()
          ? path.resolve(raw.dataDir.trim())
          : fallback.dataDir,
      maxUploadMb: clampInt(raw.maxUploadMb, 5, 500, fallback.maxUploadMb),
      maxBatchFiles: clampInt(raw.maxBatchFiles, 1, 50, fallback.maxBatchFiles),
      defaultSpeed: clampNum(raw.defaultSpeed, 0.6, 1.8, fallback.defaultSpeed),
      defaultPitch: clampNum(raw.defaultPitch, -6, 6, fallback.defaultPitch),
      defaultStyle: isStyleId(raw.defaultStyle) ? raw.defaultStyle : fallback.defaultStyle,
      autoCacheOffline: Boolean(raw.autoCacheOffline),
      ttsProvider: raw.ttsProvider === 'local' ? 'local' : 'gemini',
      localTtsUrl: typeof raw.localTtsUrl === 'string' ? raw.localTtsUrl.trim().slice(0, 300) : '',
      localTtsModel:
        typeof raw.localTtsModel === 'string' && raw.localTtsModel.trim()
          ? raw.localTtsModel.trim().slice(0, 120)
          : fallback.localTtsModel,
      localTtsVoice:
        typeof raw.localTtsVoice === 'string' && raw.localTtsVoice.trim()
          ? raw.localTtsVoice.trim().slice(0, 120)
          : fallback.localTtsVoice,
      dailyRequestLimit: clampInt(raw.dailyRequestLimit, 0, 100000, 0),
      rpmLimit: clampInt(raw.rpmLimit, 0, 1000, 0),
      pauseOnSoftLimit: raw.pauseOnSoftLimit !== undefined ? Boolean(raw.pauseOnSoftLimit) : true,
      audiobookshelfEnabled: Boolean(raw.audiobookshelfEnabled),
      audiobookshelfUrl:
        typeof raw.audiobookshelfUrl === 'string' ? raw.audiobookshelfUrl.trim().slice(0, 300) : '',
      audiobookshelfLibraryId:
        typeof raw.audiobookshelfLibraryId === 'string'
          ? raw.audiobookshelfLibraryId.trim().slice(0, 120)
          : '',
      audiobookshelfFolderId:
        typeof raw.audiobookshelfFolderId === 'string'
          ? raw.audiobookshelfFolderId.trim().slice(0, 120)
          : '',
      audiobookshelfScanAfterUpload:
        raw.audiobookshelfScanAfterUpload !== undefined
          ? Boolean(raw.audiobookshelfScanAfterUpload)
          : true,
    };
  } catch {
    return fallback;
  }
}

export function saveSettings(next: AppSettings): AppSettings {
  const updated: AppSettings = {
    ...next,
    updatedAt: new Date().toISOString(),
  };
  writeJsonAtomic(SETTINGS_FILE, updated);
  return updated;
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function isStyleId(val: unknown): val is NarrationStyleId {
  return val === 'natural' || val === 'calm' || val === 'expressive' || val === 'documentary';
}

export function validateDataDir(input: string): { ok: true; resolved: string } | { ok: false; error: string } {
  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: false, error: 'DATA_DIR cannot be empty.' };
  }
  if (trimmed.includes('\0')) {
    return { ok: false, error: 'DATA_DIR contains invalid characters.' };
  }

  const resolved = path.resolve(trimmed);
  for (const prefix of FORBIDDEN_SYSTEM_PREFIXES) {
    if (prefix === '/' && resolved === '/') {
      return { ok: false, error: 'DATA_DIR cannot be the filesystem root.' };
    }
    if (prefix !== '/' && (resolved === prefix || resolved.startsWith(prefix + path.sep))) {
      return { ok: false, error: `DATA_DIR cannot be placed inside system directory ${prefix}.` };
    }
  }

  try {
    fs.mkdirSync(resolved, { recursive: true });
    const probe = path.join(resolved, `.foliovox-write-test-${crypto.randomBytes(4).toString('hex')}`);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.unlinkSync(probe);
    return { ok: true, resolved };
  } catch (err) {
    return {
      ok: false,
      error: `DATA_DIR is not writable: ${err instanceof Error ? err.message : 'permission denied'}`,
    };
  }
}

export function getDataPaths(dataDir: string) {
  return {
    dataDir,
    epubsDir: path.join(dataDir, 'epubs'),
    audioDir: path.join(dataDir, 'audio'),
    coversDir: path.join(dataDir, 'covers'),
    voicesDir: path.join(dataDir, 'voices'),
    modelsDir: path.join(dataDir, 'voice-models'),
    libraryFile: path.join(dataDir, 'library.json'),
    queueFile: path.join(dataDir, 'queue.json'),
    customVoicesFile: path.join(dataDir, 'custom-voices.json'),
  };
}

export function ensureDataDirectories(dataDir: string): void {
  const p = getDataPaths(dataDir);
  for (const dir of [p.dataDir, p.epubsDir, p.audioDir, p.coversDir, p.voicesDir, p.modelsDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function directorySizeBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += directorySizeBytes(full);
      } else if (entry.isFile()) {
        total += fs.statSync(full).size;
      }
    }
  } catch {
    return total;
  }
  return total;
}

export function computeStorageStats(dataDir: string): StorageStats {
  const p = getDataPaths(dataDir);
  const epubsBytes = directorySizeBytes(p.epubsDir);
  const audioBytes = directorySizeBytes(p.audioDir);
  const coversBytes = directorySizeBytes(p.coversDir);
  const voicesBytes = directorySizeBytes(p.voicesDir);
  const modelsBytes = directorySizeBytes(p.modelsDir);

  let writable = false;
  try {
    fs.accessSync(dataDir, fs.constants.W_OK);
    writable = true;
  } catch {
    writable = false;
  }

  return {
    dataDir,
    configDir: CONFIG_DIR,
    epubsBytes,
    audioBytes,
    coversBytes,
    voicesBytes,
    modelsBytes,
    totalBytes: epubsBytes + audioBytes + coversBytes + voicesBytes + modelsBytes,
    writable,
  };
}

export function copyDirectoryRecursive(src: string, dest: string): void {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirectoryRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}
