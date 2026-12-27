import { spawn } from 'child_process';
import type { AppSettings, LocalTtsTestResult } from '../src/types.ts';
import { stripWavHeaderIfPresent, TTS_SAMPLE_RATE } from './tts.ts';

const BUILTIN_GEMINI_VOICES = new Set(['Kore', 'Charon', 'Zephyr', 'Puck', 'Fenrir', 'Talia']);

export function hasLocalTtsApiKey(): boolean {
  return Boolean(process.env.LOCAL_TTS_API_KEY && process.env.LOCAL_TTS_API_KEY.trim().length > 0);
}

function getLocalAuthHeaders(): Record<string, string> {
  const key = process.env.LOCAL_TTS_API_KEY?.trim();
  if (!key) return {};
  return { Authorization: `Bearer ${key}` };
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

export function validateLocalTtsUrl(
  raw: string,
): { ok: true; baseUrl: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter a local TTS server URL (for example http://kokoro:8880).' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Local TTS URL must be a valid http:// or https:// URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// URLs are supported.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Do not embed credentials in the URL. Set LOCAL_TTS_API_KEY in .env instead.' };
  }
  if (isBlockedMetadataHost(parsed.hostname)) {
    return { ok: false, error: 'Link-local and cloud metadata addresses are not allowed.' };
  }

  let pathname = parsed.pathname.replace(/\/+$/, '');
  pathname = pathname.replace(/\/v1\/audio\/speech$/i, '').replace(/\/v1$/i, '');
  const normalized = `${parsed.origin}${pathname}`;
  return { ok: true, baseUrl: normalized };
}

export function resolveLocalVoiceName(requestedVoice: string, settings: AppSettings): string {
  const trimmedReq = (requestedVoice || '').trim();
  if (trimmedReq && !BUILTIN_GEMINI_VOICES.has(trimmedReq)) {
    return trimmedReq;
  }
  return (settings.localTtsVoice || 'af_heart').trim() || 'af_heart';
}

function decodeAudioBufferToPcm(audioBuffer: Buffer, sampleRate = TTS_SAMPLE_RATE): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        'pipe:0',
        '-f',
        's16le',
        '-ar',
        String(sampleRate),
        '-ac',
        '1',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    const outChunks: Buffer[] = [];
    let stderr = '';
    proc.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 4096) stderr = stderr.slice(-4096);
    });
    proc.on('error', (err) => reject(new Error(`ffmpeg could not decode local TTS audio: ${err.message}`)));
    proc.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(outChunks));
      else reject(new Error(`ffmpeg decode failed (${code}): ${stderr.trim().slice(-300)}`));
    });
    proc.stdin.on('error', () => {
      // Handled by close listener
    });
    proc.stdin.end(audioBuffer);
  });
}

function readWavSampleRate(buf: Buffer): number | null {
  if (
    buf.length >= 28 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    return buf.readUInt32LE(24);
  }
  return null;
}

export async function synthesizeWithLocalTts(opts: {
  text: string;
  voice: string;
  speed: number;
  settings: AppSettings;
  signal?: AbortSignal;
}): Promise<Buffer> {
  const checked = validateLocalTtsUrl(opts.settings.localTtsUrl);
  if (!checked.ok) {
    throw new Error(checked.error);
  }

  const endpoint = `${checked.baseUrl}/v1/audio/speech`;
  const model = (opts.settings.localTtsModel || 'kokoro').trim() || 'kokoro';
  const voice = resolveLocalVoiceName(opts.voice, opts.settings);
  const speed = Math.max(0.5, Math.min(2.0, opts.speed || 1.0));

  const timeoutSignal = AbortSignal.timeout(120_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeoutSignal]) : timeoutSignal;

  let res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getLocalAuthHeaders(),
    },
    body: JSON.stringify({
      model,
      input: opts.text,
      voice,
      response_format: 'wav',
      speed,
    }),
    redirect: 'error',
    signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    // Fallback: some OpenAI-compatible servers only accept mp3 or pcm
    if (res.status === 400 || res.status === 422) {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getLocalAuthHeaders(),
        },
        body: JSON.stringify({
          model,
          input: opts.text,
          voice,
          response_format: 'mp3',
          speed,
        }),
        redirect: 'error',
        signal,
      });
    }
    if (!res.ok) {
      throw new Error(
        `Local TTS server returned HTTP ${res.status}: ${(errText || res.statusText).slice(0, 240)}`,
      );
    }
  }

  const arrayBuf = await res.arrayBuffer();
  const audioBuf = Buffer.from(arrayBuf);
  if (audioBuf.length === 0) {
    throw new Error('Local TTS server returned an empty audio response.');
  }

  // If it's already a 24kHz RIFF WAV, strip the header directly without re-decoding
  const wavRate = readWavSampleRate(audioBuf);
  if (wavRate === TTS_SAMPLE_RATE) {
    return stripWavHeaderIfPresent(audioBuf);
  }
  return decodeAudioBufferToPcm(audioBuf, TTS_SAMPLE_RATE);
}

export async function streamWithLocalTts(opts: {
  text: string;
  voice: string;
  speed: number;
  settings: AppSettings;
  onChunk: (pcmChunk: Buffer) => void;
  signal?: AbortSignal;
}): Promise<Buffer> {
  const checked = validateLocalTtsUrl(opts.settings.localTtsUrl);
  if (!checked.ok) {
    throw new Error(checked.error);
  }

  const endpoint = `${checked.baseUrl}/v1/audio/speech`;
  const model = (opts.settings.localTtsModel || 'kokoro').trim() || 'kokoro';
  const voice = resolveLocalVoiceName(opts.voice, opts.settings);
  const speed = Math.max(0.5, Math.min(2.0, opts.speed || 1.0));

  const timeoutSignal = AbortSignal.timeout(120_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeoutSignal]) : timeoutSignal;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getLocalAuthHeaders(),
    },
    body: JSON.stringify({
      model,
      input: opts.text,
      voice,
      response_format: 'pcm',
      speed,
    }),
    redirect: 'error',
    signal,
  });

  if (!res.ok) {
    // Fallback to non-streaming synthesis if server rejects response_format: 'pcm'
    const pcm = await synthesizeWithLocalTts(opts);
    if (!opts.signal?.aborted && pcm.length > 0) {
      opts.onChunk(pcm);
    }
    return pcm;
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const looksEncoded =
    contentType.includes('mpeg') ||
    contentType.includes('mp3') ||
    contentType.includes('wav') ||
    contentType.includes('ogg') ||
    contentType.includes('flac') ||
    contentType.includes('mp4');

  if (looksEncoded || !res.body) {
    const raw = Buffer.from(await res.arrayBuffer());
    const wavRate = readWavSampleRate(raw);
    const pcm = wavRate === TTS_SAMPLE_RATE ? stripWavHeaderIfPresent(raw) : await decodeAudioBufferToPcm(raw, TTS_SAMPLE_RATE);
    if (!opts.signal?.aborted && pcm.length > 0) {
      opts.onChunk(pcm);
    }
    return pcm;
  }

  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let leftover = Buffer.alloc(0);

  while (true) {
    if (opts.signal?.aborted) break;
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;

    const merged = leftover.length > 0 ? Buffer.concat([leftover, Buffer.from(value)]) : Buffer.from(value);
    const evenLen = merged.length - (merged.length % 2);
    if (evenLen > 0) {
      const slice = merged.subarray(0, evenLen);
      chunks.push(slice);
      opts.onChunk(slice);
    }
    leftover = merged.subarray(evenLen);
  }

  return Buffer.concat(chunks);
}

export async function testLocalTtsConnection(rawUrl: string): Promise<LocalTtsTestResult> {
  const checked = validateLocalTtsUrl(rawUrl);
  if (!checked.ok) {
    return { ok: false, message: checked.error };
  }

  const startedAt = Date.now();
  const headers = getLocalAuthHeaders();
  const voices: string[] = [];

  const extractVoices = (data: unknown) => {
    if (!data || typeof data !== 'object') return;
    const obj = data as { voices?: unknown; data?: unknown };
    const list = Array.isArray(obj.voices) ? obj.voices : Array.isArray(obj.data) ? obj.data : null;
    if (!list) return;
    for (const item of list) {
      if (typeof item === 'string' && item.trim()) {
        voices.push(item.trim());
      } else if (item && typeof item === 'object') {
        const rec = item as { id?: unknown; name?: unknown };
        if (typeof rec.id === 'string' && rec.id.trim()) voices.push(rec.id.trim());
        else if (typeof rec.name === 'string' && rec.name.trim()) voices.push(rec.name.trim());
      }
    }
  };

  for (const probePath of ['/v1/audio/voices', '/v1/models', '/health']) {
    try {
      const url = `${checked.baseUrl}${probePath}`;
      const res = await fetch(url, {
        method: 'GET',
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('json')) {
          try {
            extractVoices(await res.json());
          } catch {
            // Ignore non-standard JSON bodies
          }
        }
        const uniqueVoices = Array.from(new Set(voices)).slice(0, 120);
        return {
          ok: true,
          endpoint: checked.baseUrl,
          latencyMs: Date.now() - startedAt,
          voices: uniqueVoices.length > 0 && probePath === '/v1/audio/voices' ? uniqueVoices : undefined,
          message:
            probePath === '/v1/audio/voices' && uniqueVoices.length > 0
              ? `Connected (${Date.now() - startedAt} ms) — found ${uniqueVoices.length} voice${uniqueVoices.length === 1 ? '' : 's'}.`
              : `Connected to local TTS server (${Date.now() - startedAt} ms).`,
        };
      }
    } catch {
      // Try next probe endpoint
    }
  }

  return {
    ok: false,
    endpoint: checked.baseUrl,
    latencyMs: Date.now() - startedAt,
    message: `Could not reach ${checked.baseUrl}. Make sure the TTS container is running and reachable from FolioVox.`,
  };
}
