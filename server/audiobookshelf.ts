import fs from 'fs';
import type {
  AppSettings,
  AudiobookshelfFolder,
  AudiobookshelfLibrary,
  AudiobookshelfTestResult,
} from '../src/types.ts';
import { getEffectiveSecret, isEnvSecretSet } from './secrets.ts';

export function hasAudiobookshelfApiKey(): boolean {
  return Boolean(getEffectiveSecret('audiobookshelfApiKey'));
}

function getAbsAuthHeaders(overrideApiKey?: string): Record<string, string> {
  const token = isEnvSecretSet('audiobookshelfApiKey')
    ? getEffectiveSecret('audiobookshelfApiKey')
    : overrideApiKey?.trim() || getEffectiveSecret('audiobookshelfApiKey');
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}

export function isSafeAbsId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{1,120}$/.test(id.trim());
}

function isBlockedMetadataHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'metadata' || h === 'metadata.google.internal' || h === 'metadata.azure.internal') {
    return true;
  }
  if (h.startsWith('169.254.') || h.startsWith('fe80:')) {
    return true;
  }
  return false;
}

export function validateAudiobookshelfUrl(
  raw: string,
): { ok: true; baseUrl: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter your Audiobookshelf server URL (for example http://192.168.1.50:13378).' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Audiobookshelf URL must be a valid http:// or https:// URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// URLs are supported.' };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: 'Do not embed credentials in the URL. Set AUDIOBOOKSHELF_API_KEY in .env instead.',
    };
  }
  if (isBlockedMetadataHost(parsed.hostname)) {
    return { ok: false, error: 'Link-local and cloud metadata addresses are not allowed.' };
  }

  let pathname = parsed.pathname.replace(/\/+$/, '');
  pathname = pathname.replace(/\/api$/i, '');
  return { ok: true, baseUrl: `${parsed.origin}${pathname}` };
}

export function isAudiobookshelfReady(settings: AppSettings): boolean {
  if (!hasAudiobookshelfApiKey()) return false;
  if (!settings.audiobookshelfUrl?.trim()) return false;
  if (!settings.audiobookshelfLibraryId?.trim() || !isSafeAbsId(settings.audiobookshelfLibraryId)) return false;
  if (!settings.audiobookshelfFolderId?.trim() || !isSafeAbsId(settings.audiobookshelfFolderId)) return false;
  return validateAudiobookshelfUrl(settings.audiobookshelfUrl).ok;
}

function extractNetworkErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const e = err as { code?: unknown; name?: unknown; cause?: unknown };
  if (typeof e.code === 'string' && e.code) return e.code;
  if (e.cause && typeof e.cause === 'object') {
    const c = e.cause as { code?: unknown; name?: unknown };
    if (typeof c.code === 'string' && c.code) return c.code;
    if (typeof c.name === 'string' && c.name) return c.name;
  }
  if (typeof e.name === 'string' && e.name) return e.name;
  return '';
}

function parseLibraries(payload: unknown): AudiobookshelfLibrary[] {
  if (!payload || typeof payload !== 'object') return [];
  const list = Array.isArray((payload as { libraries?: unknown }).libraries)
    ? ((payload as { libraries: unknown[] }).libraries)
    : Array.isArray(payload)
      ? payload
      : [];

  const libraries: AudiobookshelfLibrary[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    const name = typeof rec.name === 'string' ? rec.name.trim() : id;
    const mediaType = typeof rec.mediaType === 'string' ? rec.mediaType.trim() : 'book';
    if (!id || !isSafeAbsId(id)) continue;

    const rawFolders = Array.isArray(rec.folders) ? rec.folders : [];
    const folders: AudiobookshelfFolder[] = [];
    for (const f of rawFolders) {
      if (!f || typeof f !== 'object') continue;
      const frec = f as Record<string, unknown>;
      const fid = typeof frec.id === 'string' ? frec.id.trim() : '';
      const fullPath = typeof frec.fullPath === 'string' ? frec.fullPath.trim() : '';
      const fname = typeof frec.name === 'string' && frec.name.trim() ? frec.name.trim() : fullPath || fid;
      if (fid && isSafeAbsId(fid)) {
        folders.push({ id: fid, name: fname, fullPath });
      }
    }

    libraries.push({ id, name: name || id, mediaType, folders });
  }

  // Prefer book libraries first
  libraries.sort((a, b) => {
    const aBook = a.mediaType === 'book';
    const bBook = b.mediaType === 'book';
    if (aBook !== bBook) return aBook ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return libraries;
}

export async function testAudiobookshelfConnection(
  rawUrl: string,
  overrideApiKey?: string,
): Promise<AudiobookshelfTestResult> {
  const checked = validateAudiobookshelfUrl(rawUrl);
  if (!checked.ok) {
    return { ok: false, message: checked.error };
  }
  const authHeaders = getAbsAuthHeaders(overrideApiKey);
  if (!authHeaders.Authorization) {
    return {
      ok: false,
      endpoint: checked.baseUrl,
      message: 'Audiobookshelf API key is not configured. Enter it below or set AUDIOBOOKSHELF_API_KEY in .env (generate one in Audiobookshelf under Settings → Users → API Keys).',
    };
  }

  const startedAt = Date.now();
  try {
    const res = await fetch(`${checked.baseUrl}/api/libraries`, {
      method: 'GET',
      headers: authHeaders,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });

    const latencyMs = Date.now() - startedAt;
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        endpoint: checked.baseUrl,
        latencyMs,
        message: `Reached ${checked.baseUrl}, but Audiobookshelf returned HTTP ${res.status}. Verify your Audiobookshelf API key has upload permission.`,
      };
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        endpoint: checked.baseUrl,
        latencyMs,
        message: `Audiobookshelf returned HTTP ${res.status}: ${(errText || res.statusText).slice(0, 180)}`,
      };
    }

    const data = await res.json();
    const libraries = parseLibraries(data);
    const bookLibs = libraries.filter((l) => l.mediaType === 'book');
    return {
      ok: true,
      endpoint: checked.baseUrl,
      latencyMs,
      libraries,
      message:
        libraries.length > 0
          ? `Connected to Audiobookshelf (${latencyMs} ms) — found ${bookLibs.length || libraries.length} librar${(bookLibs.length || libraries.length) === 1 ? 'y' : 'ies'}.`
          : `Connected to Audiobookshelf (${latencyMs} ms), but no libraries were returned for this API key.`,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const code = extractNetworkErrorCode(err);
    if (code === 'ECONNREFUSED') {
      return {
        ok: false,
        endpoint: checked.baseUrl,
        latencyMs,
        message: `Connection refused at ${checked.baseUrl}. Make sure Audiobookshelf is running and listening on that port.`,
      };
    }
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
      return {
        ok: false,
        endpoint: checked.baseUrl,
        latencyMs,
        message: `Could not resolve hostname in ${checked.baseUrl}. Try using the server's LAN IP address directly.`,
      };
    }
    if (code === 'TimeoutError' || code === 'ETIMEDOUT' || code === 'EHOSTUNREACH') {
      return {
        ok: false,
        endpoint: checked.baseUrl,
        latencyMs,
        message: `Timed out connecting to ${checked.baseUrl}. Check firewall rules and confirm Bindery is running on the same network.`,
      };
    }
    return {
      ok: false,
      endpoint: checked.baseUrl,
      latencyMs,
      message: `Could not reach ${checked.baseUrl}${code ? ` (${code})` : ''}.`,
    };
  }
}

export async function uploadM4bToAudiobookshelf(opts: {
  settings: AppSettings;
  filePath: string;
  fileName: string;
  title: string;
  author: string;
}): Promise<{ scanned: boolean }> {
  const checked = validateAudiobookshelfUrl(opts.settings.audiobookshelfUrl);
  if (!checked.ok) {
    throw new Error(checked.error);
  }
  if (!hasAudiobookshelfApiKey()) {
    throw new Error('AUDIOBOOKSHELF_API_KEY is not configured on the server.');
  }
  const libraryId = opts.settings.audiobookshelfLibraryId.trim();
  const folderId = opts.settings.audiobookshelfFolderId.trim();
  if (!libraryId || !isSafeAbsId(libraryId)) {
    throw new Error('Select a valid Audiobookshelf target library in Settings.');
  }
  if (!folderId || !isSafeAbsId(folderId)) {
    throw new Error('Select a valid Audiobookshelf target folder in Settings.');
  }

  const m4bBuffer = await fs.promises.readFile(opts.filePath);
  if (m4bBuffer.length === 0) {
    throw new Error('Generated M4B file is empty.');
  }

  const safeFileName =
    opts.fileName.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'audiobook.m4b';
  const finalFileName = safeFileName.toLowerCase().endsWith('.m4b')
    ? safeFileName
    : `${safeFileName}.m4b`;

  const fd = new FormData();
  fd.append('title', opts.title.trim().slice(0, 200) || 'Untitled Audiobook');
  if (opts.author.trim()) {
    fd.append('author', opts.author.trim().slice(0, 140));
  }
  fd.append('library', libraryId);
  fd.append('folder', folderId);
  const blob = new Blob([new Uint8Array(m4bBuffer)], { type: 'audio/mp4' });
  fd.append('0', blob, finalFileName);

  const uploadRes = await fetch(`${checked.baseUrl}/api/upload`, {
    method: 'POST',
    headers: getAbsAuthHeaders(),
    body: fd,
    redirect: 'error',
    signal: AbortSignal.timeout(300_000),
  });

  if (uploadRes.status === 401 || uploadRes.status === 403) {
    throw new Error(
      `Audiobookshelf rejected upload (HTTP ${uploadRes.status}). Make sure AUDIOBOOKSHELF_API_KEY belongs to a user with upload permission.`,
    );
  }
  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '');
    throw new Error(
      `Audiobookshelf upload failed (HTTP ${uploadRes.status}): ${(errText || uploadRes.statusText).slice(0, 240)}`,
    );
  }

  let scanned = false;
  if (opts.settings.audiobookshelfScanAfterUpload) {
    try {
      const scanRes = await fetch(
        `${checked.baseUrl}/api/libraries/${encodeURIComponent(libraryId)}/scan`,
        {
          method: 'POST',
          headers: getAbsAuthHeaders(),
          redirect: 'error',
          signal: AbortSignal.timeout(15_000),
        },
      );
      scanned = scanRes.ok;
    } catch {
      // Upload already succeeded; ignore transient scan failure
    }
  }

  return { scanned };
}
