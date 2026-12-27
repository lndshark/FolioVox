import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { CONFIG_DIR } from './config.ts';
import type { AppSettings, TtsProvider, UsageDayRecord, UsageSnapshot } from '../src/types.ts';

const USAGE_FILE = path.join(CONFIG_DIR, 'usage.json');
const MAX_HISTORY_DAYS = 14;

interface PersistedUsage {
  recentTimestamps: number[];
  daily: Record<string, UsageDayRecord>;
  totalRequests: number;
  totalCharacters: number;
  totalAudioSeconds: number;
  cooldownUntil: string | null;
  lastRateLimitMessage: string | null;
  updatedAt: string;
}

function getTodayKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function emptyDay(date: string): UsageDayRecord {
  return {
    date,
    requests: 0,
    geminiRequests: 0,
    localRequests: 0,
    characters: 0,
    audioSeconds: 0,
    rateLimitHits: 0,
  };
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

let state: PersistedUsage = loadPersistedUsage();

function loadPersistedUsage(): PersistedUsage {
  const fallback: PersistedUsage = {
    recentTimestamps: [],
    daily: {},
    totalRequests: 0,
    totalCharacters: 0,
    totalAudioSeconds: 0,
    cooldownUntil: null,
    lastRateLimitMessage: null,
    updatedAt: new Date().toISOString(),
  };

  try {
    if (!fs.existsSync(USAGE_FILE)) return fallback;
    const raw = JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8')) as Partial<PersistedUsage>;
    return {
      recentTimestamps: Array.isArray(raw.recentTimestamps)
        ? raw.recentTimestamps.filter((n) => typeof n === 'number' && Number.isFinite(n))
        : [],
      daily: raw.daily && typeof raw.daily === 'object' ? raw.daily : {},
      totalRequests: typeof raw.totalRequests === 'number' ? raw.totalRequests : 0,
      totalCharacters: typeof raw.totalCharacters === 'number' ? raw.totalCharacters : 0,
      totalAudioSeconds: typeof raw.totalAudioSeconds === 'number' ? raw.totalAudioSeconds : 0,
      cooldownUntil: typeof raw.cooldownUntil === 'string' ? raw.cooldownUntil : null,
      lastRateLimitMessage: typeof raw.lastRateLimitMessage === 'string' ? raw.lastRateLimitMessage : null,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : fallback.updatedAt,
    };
  } catch {
    return fallback;
  }
}

function pruneState(): void {
  const cutoff = Date.now() - 60_000;
  state.recentTimestamps = state.recentTimestamps.filter((t) => t > cutoff);

  const keys = Object.keys(state.daily).sort();
  if (keys.length > MAX_HISTORY_DAYS) {
    for (const oldKey of keys.slice(0, keys.length - MAX_HISTORY_DAYS)) {
      delete state.daily[oldKey];
    }
  }

  if (state.cooldownUntil && Date.parse(state.cooldownUntil) <= Date.now()) {
    state.cooldownUntil = null;
    state.lastRateLimitMessage = null;
  }
}

function persistUsage(): void {
  state.updatedAt = new Date().toISOString();
  try {
    writeJsonAtomic(USAGE_FILE, state);
  } catch {
    // Non-fatal: keep in-memory counters updated
  }
}

export function recordTtsRequest(opts: {
  provider: TtsProvider;
  characters: number;
  audioSeconds?: number;
}): void {
  pruneState();
  const now = Date.now();
  const todayKey = getTodayKey(new Date(now));
  const day = state.daily[todayKey] || emptyDay(todayKey);

  day.requests += 1;
  if (opts.provider === 'local') day.localRequests += 1;
  else day.geminiRequests += 1;
  day.characters += Math.max(0, Math.round(opts.characters));
  if (opts.audioSeconds && Number.isFinite(opts.audioSeconds) && opts.audioSeconds > 0) {
    day.audioSeconds = Number((day.audioSeconds + opts.audioSeconds).toFixed(2));
  }
  state.daily[todayKey] = day;

  // Track rolling 1-minute window for Gemini requests (used for RPM soft limit)
  if (opts.provider === 'gemini') {
    state.recentTimestamps.push(now);
  }

  state.totalRequests += 1;
  state.totalCharacters += Math.max(0, Math.round(opts.characters));
  if (opts.audioSeconds && Number.isFinite(opts.audioSeconds) && opts.audioSeconds > 0) {
    state.totalAudioSeconds = Number((state.totalAudioSeconds + opts.audioSeconds).toFixed(2));
  }

  persistUsage();
}

export function recordRateLimitHit(opts: {
  retryAfterMs?: number | null;
  message?: string;
}): void {
  pruneState();
  const todayKey = getTodayKey();
  const day = state.daily[todayKey] || emptyDay(todayKey);
  day.rateLimitHits += 1;
  state.daily[todayKey] = day;

  const waitMs =
    opts.retryAfterMs && Number.isFinite(opts.retryAfterMs) && opts.retryAfterMs > 0
      ? Math.min(opts.retryAfterMs, 60 * 60 * 1000)
      : 60_000;
  state.cooldownUntil = new Date(Date.now() + waitMs).toISOString();
  state.lastRateLimitMessage = opts.message || 'Rate limit reached — cooling down before retrying.';
  persistUsage();
}

export function resetTodayUsage(): UsageSnapshot {
  const todayKey = getTodayKey();
  state.daily[todayKey] = emptyDay(todayKey);
  state.recentTimestamps = [];
  state.cooldownUntil = null;
  state.lastRateLimitMessage = null;
  persistUsage();
  return getUsageSnapshot();
}

export function getUsageSnapshot(): UsageSnapshot {
  pruneState();
  const todayKey = getTodayKey();
  const today = state.daily[todayKey] || emptyDay(todayKey);

  // Build chronological 7-day history including today
  const history: UsageDayRecord[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = getTodayKey(d);
    history.push(state.daily[key] || emptyDay(key));
  }

  return {
    today: { ...today },
    requestsLastMinute: state.recentTimestamps.length,
    totalRequests: state.totalRequests,
    totalCharacters: state.totalCharacters,
    totalAudioSeconds: state.totalAudioSeconds,
    history,
    cooldownUntil: state.cooldownUntil,
    lastRateLimitMessage: state.lastRateLimitMessage,
    updatedAt: state.updatedAt,
  };
}

export function checkSoftLimits(
  settings: AppSettings,
  provider: TtsProvider,
): { allowed: true } | { allowed: false; reason: string; waitMs?: number; isDaily?: boolean } {
  if (provider === 'local') return { allowed: true };
  pruneState();

  const todayKey = getTodayKey();
  const today = state.daily[todayKey] || emptyDay(todayKey);

  if (settings.dailyRequestLimit > 0 && today.geminiRequests >= settings.dailyRequestLimit) {
    return {
      allowed: false,
      isDaily: true,
      reason: `Configured daily Gemini request limit reached (${today.geminiRequests}/${settings.dailyRequestLimit}). Raise or reset it in Settings > Engine & Usage, or switch to a local TTS server.`,
    };
  }

  if (settings.rpmLimit > 0 && state.recentTimestamps.length >= settings.rpmLimit) {
    const oldest = state.recentTimestamps[0];
    const waitMs = Math.max(1000, 60_000 - (Date.now() - oldest));
    return {
      allowed: false,
      waitMs,
      reason: `Configured per-minute Gemini limit reached (${state.recentTimestamps.length}/${settings.rpmLimit} RPM). Wait ~${Math.ceil(waitMs / 1000)}s.`,
    };
  }

  return { allowed: true };
}
