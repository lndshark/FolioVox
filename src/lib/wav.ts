export const STREAM_SAMPLE_RATE = 24000;

export function pcm16ChunksToWavBlob(
  chunks: Uint8Array<ArrayBuffer>[],
  sampleRate = STREAM_SAMPLE_RATE,
): Blob {
  let pcmLength = 0;
  for (const c of chunks) pcmLength += c.byteLength;

  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, 'data');
  view.setUint32(40, pcmLength, true);

  return new Blob([header, ...chunks], { type: 'audio/wav' });
}

export function pcm16ToFloat32(bytes: Uint8Array): Float32Array<ArrayBuffer> {
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(new ArrayBuffer(sampleCount * 4));
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

/**
 * Pure client-side granular overlap-add pitch shifter for independent pitch control
 * without changing playback duration/speed. Returns a WAV Blob.
 */
export function pitchShiftMonoAudioBuffer(
  buffer: AudioBuffer,
  semitones: number,
): Float32Array {
  const input = buffer.getChannelData(0);
  if (Math.abs(semitones) < 0.05) return input;

  const pitchRatio = Math.pow(2, semitones / 12);
  const length = input.length;
  const output = new Float32Array(length);
  const weightSum = new Float32Array(length);

  const grainSize = Math.round(buffer.sampleRate * 0.055); // ~55ms window for speech clarity
  const hopOut = Math.round(grainSize / 2);

  // Precompute Hann window
  const win = new Float32Array(grainSize);
  for (let i = 0; i < grainSize; i++) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (grainSize - 1)));
  }

  for (let pos = 0; pos < length; pos += hopOut) {
    for (let i = 0; i < grainSize; i++) {
      const outIdx = pos + i;
      if (outIdx >= length) break;
      const srcPos = pos + i * pitchRatio;
      const i0 = Math.floor(srcPos);
      if (i0 >= 0 && i0 + 1 < length) {
        const frac = srcPos - i0;
        const sample = input[i0] * (1 - frac) + input[i0 + 1] * frac;
        const w = win[i];
        output[outIdx] += sample * w;
        weightSum[outIdx] += w;
      }
    }
  }

  for (let i = 0; i < length; i++) {
    if (weightSum[i] > 0.0001) {
      output[i] = Math.max(-1, Math.min(1, output[i] / weightSum[i]));
    } else {
      output[i] = input[i];
    }
  }
  return output;
}

export function float32ToWavBlob(samples: Float32Array, sampleRate: number): Blob {
  const byteLength = samples.length * 2;
  const buffer = new ArrayBuffer(44 + byteLength);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + byteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, byteLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}
