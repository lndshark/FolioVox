import { GoogleGenAI } from '@google/genai';
import type { NarrationStyleId, StylePreset, VoiceId, VoiceOption } from '../src/types.ts';

export const TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const TTS_SAMPLE_RATE = 24000;
export const TTS_CHANNELS = 1;
export const TTS_BITS_PER_SAMPLE = 16;

// Dedicated module-scope audioAi client using v1beta as required by Gemini 3.8 TTS models
export const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export const VOICE_CATALOG: VoiceOption[] = [
  {
    id: 'Kore',
    name: 'Kore',
    genderLabel: 'Warm alto',
    tone: 'Composed, clear, intimate',
    bestFor: 'Literary fiction & memoirs',
    sampleLine: 'Every morning brought a quiet invitation to see the familiar harbor in new light.',
  },
  {
    id: 'Charon',
    name: 'Charon',
    genderLabel: 'Deep baritone',
    tone: 'Grounded, resonant, measured',
    bestFor: 'History, classics & essays',
    sampleLine: 'The archives lay silent beneath the lantern while the century turned outside the window.',
  },
  {
    id: 'Zephyr',
    name: 'Zephyr',
    genderLabel: 'Airy soprano',
    tone: 'Bright, agile, articulate',
    bestFor: 'Contemporary fiction & guides',
    sampleLine: 'Follow the trail past the stone bridge and listen for the shifting tide along the cove.',
  },
  {
    id: 'Puck',
    name: 'Puck',
    genderLabel: 'Lively tenor',
    tone: 'Engaged, expressive, nimble',
    bestFor: 'Adventure & dialogue-rich books',
    sampleLine: 'Nobody expected the compass needle to spin three full turns before settling due north.',
  },
  {
    id: 'Fenrir',
    name: 'Fenrir',
    genderLabel: 'Rich bass-baritone',
    tone: 'Steady, dramatic, commanding',
    bestFor: 'Thrillers, science fiction & epics',
    sampleLine: 'Far beyond the glass observatory, a thin band of silver traced the edge of the ridge.',
  },
  {
    id: 'Talia',
    name: 'Talia',
    genderLabel: 'Early-20s Australian',
    tone: 'Alluring, velvety, articulate',
    bestFor: 'Romance, contemporary fiction & essays',
    sampleLine: 'The harbour lights were just turning silver across the water as I settled in and opened the first chapter.',
    baseVoice: 'Zephyr',
    language: 'en-AU',
    pitchOffset: -1,
    styleDirective:
      'Young Australian woman in her early twenties with a polished, natural Sydney accent; alluring, velvety, warm and pleasant voice, poised, articulate, and well-educated audiobook narrator with effortless confidence and subtle intimacy',
  },
];

export const STYLE_PRESETS: StylePreset[] = [
  {
    id: 'natural',
    label: 'Natural Narrator',
    description: 'Balanced studio pacing for everyday listening',
    directive: 'Warm, clear, natural audiobook narrator with balanced cadence and crisp diction',
  },
  {
    id: 'calm',
    label: 'Calm Evening',
    description: 'Unhurried, soothing delivery for bedtime listening',
    directive: 'Gentle, unhurried, soothing late-night audiobook reader with soft natural pauses',
  },
  {
    id: 'expressive',
    label: 'Expressive Storyteller',
    description: 'Dynamic inflection suited for novels and scenes',
    directive: 'Engaging, expressive literary storyteller with nuanced emotional pacing',
  },
  {
    id: 'documentary',
    label: 'Crisp Documentary',
    description: 'Clear, authoritative tone for non-fiction',
    directive: 'Clear, authoritative, articulate non-fiction documentary narrator',
  },
];

export function isValidVoice(voice: string): voice is VoiceId {
  return VOICE_CATALOG.some((v) => v.id === voice);
}

export function isValidStyle(style: string): style is NarrationStyleId {
  return STYLE_PRESETS.some((s) => s.id === style);
}

export function buildSpeechStyleDirective(
  style: NarrationStyleId,
  speed: number,
  pitch: number,
  extraStyleDirective?: string,
): string {
  const preset = STYLE_PRESETS.find((s) => s.id === style) || STYLE_PRESETS[0];
  const parts: string[] = [];
  if (extraStyleDirective && extraStyleDirective.trim()) {
    parts.push(extraStyleDirective.trim());
  }
  parts.push(preset.directive);

  if (speed <= 0.85) {
    parts.push('speak at a slow, deliberate pace');
  } else if (speed >= 1.25) {
    parts.push('speak at a brisk, lively pace');
  }

  if (pitch <= -2) {
    parts.push('with a slightly deeper, warmer register');
  } else if (pitch >= 2) {
    parts.push('with a slightly lighter, brighter register');
  }

  return parts.join(', ');
}

export function splitTextIntoChunks(text: string, maxChars = 1400): string[] {
  const cleaned = text.replace(/\s+\n/g, '\n').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];

  const paragraphs = cleaned.split(/\n{2,}/);
  const chunks: string[] = [];
  let current = '';

  const pushSentenceSplit = (para: string) => {
    const sentences = para.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) || [para];
    for (const sentence of sentences) {
      const trimmed = sentence.trim();
      if (!trimmed) continue;
      if (trimmed.length > maxChars) {
        // Hard fallback split on word boundaries
        const words = trimmed.split(/\s+/);
        let wordChunk = '';
        for (const w of words) {
          if ((wordChunk + ' ' + w).trim().length > maxChars && wordChunk) {
            chunks.push(wordChunk.trim());
            wordChunk = w;
          } else {
            wordChunk = (wordChunk + ' ' + w).trim();
          }
        }
        if (wordChunk) chunks.push(wordChunk.trim());
      } else if ((current + ' ' + trimmed).trim().length > maxChars && current) {
        chunks.push(current.trim());
        current = trimmed;
      } else {
        current = current ? `${current} ${trimmed}` : trimmed;
      }
    }
  };

  for (const para of paragraphs) {
    const p = para.trim();
    if (!p) continue;
    if ((current + '\n\n' + p).trim().length <= maxChars) {
      current = current ? `${current}\n\n${p}` : p;
    } else if (p.length <= maxChars) {
      if (current) chunks.push(current.trim());
      current = p;
    } else {
      if (current) {
        chunks.push(current.trim());
        current = '';
      }
      pushSentenceSplit(p);
    }
  }

  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

export function createWavHeader(pcmByteLength: number, sampleRate = TTS_SAMPLE_RATE): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * TTS_CHANNELS * (TTS_BITS_PER_SAMPLE / 8);
  const blockAlign = TTS_CHANNELS * (TTS_BITS_PER_SAMPLE / 8);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmByteLength, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // Audio format = PCM
  header.writeUInt16LE(TTS_CHANNELS, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(TTS_BITS_PER_SAMPLE, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmByteLength, 40);
  return header;
}

export function wrapPcmInWav(pcmBuffer: Buffer, sampleRate = TTS_SAMPLE_RATE): Buffer {
  return Buffer.concat([createWavHeader(pcmBuffer.length, sampleRate), pcmBuffer]);
}

export function stripWavHeaderIfPresent(buf: Buffer): Buffer {
  if (
    buf.length > 44 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    // Locate the 'data' subchunk safely
    let offset = 12;
    while (offset + 8 <= buf.length) {
      const subId = buf.subarray(offset, offset + 4).toString('ascii');
      const subSize = buf.readUInt32LE(offset + 4);
      if (subId === 'data') {
        const start = offset + 8;
        const end = Math.min(buf.length, start + subSize);
        return buf.subarray(start, end);
      }
      offset += 8 + subSize;
    }
    return buf.subarray(44);
  }
  return buf;
}

export function computeWavDurationSeconds(pcmByteLength: number, sampleRate = TTS_SAMPLE_RATE): number {
  const bytesPerSecond = sampleRate * TTS_CHANNELS * (TTS_BITS_PER_SAMPLE / 8);
  if (bytesPerSecond <= 0) return 0;
  return Math.max(0.5, Number((pcmByteLength / bytesPerSecond).toFixed(2)));
}

export function hasGeminiApiKey(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

export function isRateLimitError(err: unknown): boolean {
  const status = (err as { status?: number; code?: number })?.status ?? (err as { code?: number })?.code;
  if (status === 429) return true;
  const message = err instanceof Error ? err.message : String(err);
  return /RESOURCE_EXHAUSTED|\b429\b|quota|rate.?limit|too many requests/i.test(message);
}

export function isDailyQuotaError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /per.?day|PerDay|daily|GenerateRequestsPerDay|limit:\s*0\b/i.test(message);
}

export function parseRetryAfterMs(err: unknown): number | null {
  const maybeHeaders = (err as { headers?: { get?: (k: string) => string | null } })?.headers;
  const headerVal = typeof maybeHeaders?.get === 'function' ? maybeHeaders.get('retry-after') : null;
  if (headerVal) {
    const secs = Number.parseFloat(headerVal);
    if (Number.isFinite(secs) && secs > 0) return Math.round(secs * 1000);
  }

  const raw = err instanceof Error ? err.message : String(err);
  const retryInMatch = raw.match(/retry\s+in\s+([\d.]+)\s*(ms|s|m)?/i);
  if (retryInMatch) {
    const val = Number.parseFloat(retryInMatch[1]);
    const unit = (retryInMatch[2] || 's').toLowerCase();
    if (Number.isFinite(val) && val > 0) {
      if (unit === 'ms') return Math.round(val);
      if (unit === 'm') return Math.round(val * 60_000);
      return Math.round(val * 1000);
    }
  }

  const retryDelayMatch = raw.match(/retryDelay["']?\s*[:=]\s*["']?([\d.]+)s/i);
  if (retryDelayMatch) {
    const val = Number.parseFloat(retryDelayMatch[1]);
    if (Number.isFinite(val) && val > 0) return Math.round(val * 1000);
  }

  return null;
}

export function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function withRateLimitRetry<T>(
  fn: () => Promise<T>,
  opts: {
    maxRetries?: number;
    maxWaitMs?: number;
    signal?: AbortSignal;
    onRetry?: (attempt: number, waitMs: number) => void;
  } = {},
): Promise<T> {
  const maxRetries = opts.maxRetries ?? 2;
  const maxWaitMs = opts.maxWaitMs ?? 20_000;

  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      if (!isRateLimitError(err) || isDailyQuotaError(err) || attempt >= maxRetries) {
        throw err;
      }
      const hinted = parseRetryAfterMs(err);
      const backoff = Math.round(3000 * Math.pow(2, attempt) + Math.random() * 600);
      const waitMs = Math.min(maxWaitMs, hinted !== null ? hinted + 600 : backoff);
      attempt++;
      opts.onRetry?.(attempt, waitMs);
      await sleepWithSignal(waitMs, opts.signal);
    }
  }
}

export function formatGeminiError(err: unknown): { status: number; message: string; isRateLimit?: boolean; isDailyQuota?: boolean } {
  const message = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|API key not valid|PERMISSION_DENIED|403/i.test(message)) {
    return {
      status: 403,
      message:
        'Gemini API key could not be verified. Check GEMINI_API_KEY in Settings > Secrets (or your Docker .env file).',
    };
  }
  if (isRateLimitError(err)) {
    if (isDailyQuotaError(err)) {
      return {
        status: 429,
        isRateLimit: true,
        isDailyQuota: true,
        message:
          'Daily Gemini speech synthesis quota reached. Wait for the quota reset or check your API plan/billing in Google AI Studio.',
      };
    }
    const retryMs = parseRetryAfterMs(err);
    const waitHint = retryMs && retryMs >= 1000 ? ` Retry in ~${Math.ceil(retryMs / 1000)}s.` : ' Please wait about a minute and try again.';
    return {
      status: 429,
      isRateLimit: true,
      message: `Speech synthesis rate limit reached.${waitHint}`,
    };
  }
  return {
    status: 500,
    message: message || 'Speech synthesis failed unexpectedly.',
  };
}

export async function synthesizeTextToWavBuffer(opts: {
  text: string;
  voice: VoiceId;
  language?: string;
  style: NarrationStyleId;
  speed: number;
  pitch: number;
  extraStyleDirective?: string;
  maxRetries?: number;
  maxWaitMs?: number;
  signal?: AbortSignal;
  onRetry?: (attempt: number, waitMs: number) => void;
}): Promise<Buffer> {
  if (!hasGeminiApiKey()) {
    throw new Error('GEMINI_API_KEY is not configured on the server. Set it in Settings > Secrets or your Docker environment.');
  }

  const directive = buildSpeechStyleDirective(opts.style, opts.speed, opts.pitch, opts.extraStyleDirective);

  return withRateLimitRetry(
    async () => {
      const interaction = await audioAi.interactions.create({
        model: TTS_MODEL,
        input: [
          {
            type: 'text',
            text: opts.text,
            annotations: [
              {
                type: 'speech_metadata',
                style: directive,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: opts.language || 'en-US',
              voice: opts.voice,
            },
          ],
        },
        store: false,
      });

      const audioData = interaction.output_audio?.data;
      if (!audioData) {
        throw new Error('No audio data was returned from the speech engine.');
      }
      return Buffer.from(audioData, 'base64');
    },
    {
      maxRetries: opts.maxRetries ?? 2,
      maxWaitMs: opts.maxWaitMs ?? 20_000,
      signal: opts.signal,
      onRetry: opts.onRetry,
    },
  );
}

export async function streamTextToPcm(opts: {
  text: string;
  voice: VoiceId;
  language?: string;
  style: NarrationStyleId;
  speed: number;
  pitch: number;
  extraStyleDirective?: string;
  onChunk: (pcmChunk: Buffer) => void;
  signal?: AbortSignal;
  maxRetries?: number;
  maxWaitMs?: number;
  onRetry?: (attempt: number, waitMs: number) => void;
}): Promise<Buffer> {
  if (!hasGeminiApiKey()) {
    throw new Error('GEMINI_API_KEY is not configured on the server. Set it in Settings > Secrets or your Docker environment.');
  }

  const directive = buildSpeechStyleDirective(opts.style, opts.speed, opts.pitch, opts.extraStyleDirective);
  const maxRetries = opts.maxRetries ?? 2;
  const maxWaitMs = opts.maxWaitMs ?? 18_000;

  let attempt = 0;
  while (true) {
    const chunks: Buffer[] = [];
    try {
      const stream = await audioAi.interactions.create({
        model: TTS_MODEL,
        input: [
          {
            type: 'text',
            text: opts.text,
            annotations: [
              {
                type: 'speech_metadata',
                style: directive,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: opts.language || 'en-US',
              voice: opts.voice,
            },
          ],
        },
        stream: true,
        store: false,
      });

      for await (const event of stream) {
        if (opts.signal?.aborted) {
          break;
        }
        if (event.event_type === 'step.delta' && event.delta?.type === 'audio' && event.delta.data) {
          const pcm = Buffer.from(event.delta.data, 'base64');
          if (pcm.length > 0) {
            chunks.push(pcm);
            opts.onChunk(pcm);
          }
        }
      }
      return Buffer.concat(chunks);
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      // Only retry if no audio has already been emitted to the client
      if (chunks.length > 0 || !isRateLimitError(err) || isDailyQuotaError(err) || attempt >= maxRetries) {
        throw err;
      }
      const hinted = parseRetryAfterMs(err);
      const backoff = Math.round(3000 * Math.pow(2, attempt) + Math.random() * 600);
      const waitMs = Math.min(maxWaitMs, hinted !== null ? hinted + 600 : backoff);
      attempt++;
      opts.onRetry?.(attempt, waitMs);
      await sleepWithSignal(waitMs, opts.signal);
    }
  }
}
