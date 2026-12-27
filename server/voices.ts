import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import { audioAi, VOICE_CATALOG, hasGeminiApiKey } from './tts.ts';
import type { BaseVoiceId, VoiceOption } from '../src/types.ts';

const analyzeAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export interface CustomVoiceRecord {
  id: string; // e.g., clone_abc123 or mdl_abc123
  kind: 'clone' | 'model';
  name: string;
  genderLabel: string;
  tone: string;
  bestFor: string;
  sampleLine: string;
  baseVoice: BaseVoiceId;
  styleDirective: string;
  pitchOffset: number;
  // Clone reference audio
  sampleFile?: string;
  sampleBytes?: number;
  sampleMime?: string;
  referenceTranscript?: string;
  // Uploaded voice model file
  modelFile?: string;
  modelFileName?: string;
  modelFormat?: string;
  modelBytes?: number;
  modelSha256?: string;
  notes?: string;
  createdAt: string;
}

const VALID_BASE_VOICES: BaseVoiceId[] = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'];

function normalizeBaseVoice(v: unknown): BaseVoiceId {
  if (typeof v === 'string' && (VALID_BASE_VOICES as string[]).includes(v)) {
    return v as BaseVoiceId;
  }
  return 'Kore';
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmp = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function loadCustomVoices(filePath: string): CustomVoiceRecord[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as CustomVoiceRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomVoices(filePath: string, list: CustomVoiceRecord[]): void {
  writeJsonAtomic(filePath, list);
}

export function toVoiceOption(rec: CustomVoiceRecord): VoiceOption {
  return {
    id: rec.id,
    name: rec.name,
    genderLabel: rec.genderLabel,
    tone: rec.tone,
    bestFor: rec.bestFor,
    sampleLine: rec.sampleLine,
    kind: rec.kind,
    baseVoice: rec.baseVoice,
    styleDirective: rec.styleDirective,
    pitchOffset: rec.pitchOffset,
    referenceTranscript: rec.referenceTranscript,
    modelFileName: rec.modelFileName,
    modelFormat: rec.modelFormat,
    modelBytes: rec.modelBytes,
    modelSha256: rec.modelSha256,
    hasSampleAudio: Boolean(rec.sampleFile),
    sampleBytes: rec.sampleBytes,
    sampleMime: rec.sampleMime,
    notes: rec.notes,
    createdAt: rec.createdAt,
  };
}

export function getAllVoiceOptions(customVoices: CustomVoiceRecord[]): VoiceOption[] {
  const builtin: VoiceOption[] = VOICE_CATALOG.map((v) => ({
    ...v,
    kind: 'builtin',
    baseVoice: v.baseVoice || (v.id as BaseVoiceId),
    language: v.language || 'en-US',
  }));
  return [...customVoices.map(toVoiceOption), ...builtin];
}

export function resolveVoiceForSynthesis(
  voiceId: string,
  customVoices: CustomVoiceRecord[],
  userPitch: number,
): {
  baseVoice: BaseVoiceId;
  language: string;
  extraStyleDirective?: string;
  effectivePitch: number;
} {
  const custom = customVoices.find((c) => c.id === voiceId);
  if (custom) {
    return {
      baseVoice: normalizeBaseVoice(custom.baseVoice),
      language: 'en-US',
      extraStyleDirective: custom.styleDirective || undefined,
      effectivePitch: Math.max(-6, Math.min(6, userPitch + (custom.pitchOffset || 0))),
    };
  }
  const builtin = VOICE_CATALOG.find((v) => v.id === voiceId);
  if (builtin) {
    return {
      baseVoice: normalizeBaseVoice(builtin.baseVoice || builtin.id),
      language: builtin.language || 'en-US',
      extraStyleDirective: builtin.styleDirective || undefined,
      effectivePitch: Math.max(-6, Math.min(6, userPitch + (builtin.pitchOffset || 0))),
    };
  }
  return { baseVoice: normalizeBaseVoice(voiceId), language: 'en-US', effectivePitch: userPitch };
}

export async function analyzeVoiceSampleWithGemini(opts: {
  audioBuffer: Buffer;
  mimeType: string;
}): Promise<{
  transcript: string;
  baseVoice: BaseVoiceId;
  genderLabel: string;
  tone: string;
  styleDirective: string;
  pitchOffset: number;
}> {
  if (!hasGeminiApiKey()) {
    throw new Error('GEMINI_API_KEY is required to automatically analyze voice clone samples.');
  }

  const base64Audio = opts.audioBuffer.toString('base64');
  const safeMime = opts.mimeType || 'audio/wav';

  // 1. Transcribe the reference clip with Gemini 3.5 Transcribe
  let transcript = '';
  try {
    const tr = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        { type: 'audio', data: base64Audio, mime_type: safeMime },
        { type: 'text', text: 'Transcribe this short voice reference sample accurately.' },
      ],
      store: false,
    });
    transcript = (tr.output_text || '').trim();
  } catch {
    transcript = '';
  }

  // 2. Analyze vocal timbre, register, pacing & closest Gemini base voice via gemini-helium
  const profileInteraction = await analyzeAi.interactions.create({
    model: 'gemini-helium',
    input: [
      { type: 'audio', data: base64Audio, mime_type: safeMime },
      {
        type: 'text',
        text:
          'Analyze the speaker voice qualities in this audio clip for creating an audiobook narrator persona. ' +
          'Choose the closest baseVoice from: Kore (warm alto), Charon (deep baritone), Zephyr (airy soprano), Puck (lively tenor), Fenrir (rich bass-baritone). ' +
          'Provide a concise styleDirective describing pitch register, warmth, cadence, articulation, breathiness, and energy so a TTS engine closely evokes this narrator. ' +
          'Suggest pitchOffset integer from -3 to +3 semitones relative to the baseVoice.',
      },
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          baseVoice: {
            type: 'string',
            enum: ['Kore', 'Charon', 'Zephyr', 'Puck', 'Fenrir'],
          },
          genderLabel: { type: 'string', description: 'Short vocal register label, e.g. Warm baritone' },
          tone: { type: 'string', description: '2-3 adjectives describing vocal tone' },
          styleDirective: {
            type: 'string',
            description: 'Rich style prompt capturing voice timbre, pacing, warmth, and cadence',
          },
          pitchOffset: { type: 'integer', minimum: -3, maximum: 3 },
        },
        required: ['baseVoice', 'genderLabel', 'tone', 'styleDirective', 'pitchOffset'],
      },
    },
    store: false,
  });

  const rawJson = profileInteraction.output_text?.trim() || '{}';
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  return {
    transcript,
    baseVoice: normalizeBaseVoice(parsed.baseVoice),
    genderLabel: typeof parsed.genderLabel === 'string' && parsed.genderLabel.trim()
      ? parsed.genderLabel.trim().slice(0, 40)
      : 'Custom clone',
    tone: typeof parsed.tone === 'string' && parsed.tone.trim()
      ? parsed.tone.trim().slice(0, 80)
      : 'Natural, expressive',
    styleDirective: typeof parsed.styleDirective === 'string' && parsed.styleDirective.trim()
      ? parsed.styleDirective.trim().slice(0, 260)
      : 'Natural, warm audiobook narrator matching a calm measured vocal timbre',
    pitchOffset: Number.isFinite(Number(parsed.pitchOffset))
      ? Math.max(-3, Math.min(3, Math.round(Number(parsed.pitchOffset))))
      : 0,
  };
}

export function detectModelFormat(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.onnx') return 'ONNX (Piper / Kokoro)';
  if (ext === '.safetensors') return 'SafeTensors';
  if (ext === '.pth' || ext === '.pt') return 'PyTorch Weights';
  if (ext === '.bin') return 'Binary Weights';
  if (ext === '.json') return 'Voice Config JSON';
  return ext.replace('.', '').toUpperCase() || 'MODEL';
}
