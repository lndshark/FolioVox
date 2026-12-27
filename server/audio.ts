import { execFile, spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export const DEFAULT_AUDIO_BITRATE = '64k';

function escapeFfmetadataValue(val: string): string {
  return val
    .replace(/\\/g, '\\\\')
    .replace(/=/g, '\\=')
    .replace(/;/g, '\\;')
    .replace(/#/g, '\\#')
    .replace(/\r?\n/g, ' ');
}

function safeUnlink(filePath: string | null | undefined): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // Ignore cleanup errors
  }
}

export function getAudioMimeType(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.m4b' || ext === '.m4a' || ext === '.mp4') return 'audio/mp4';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.ogg' || ext === '.opus') return 'audio/ogg';
  return 'audio/wav';
}

export function findBookCoverPath(coversDir: string, bookId: string): string | null {
  for (const ext of ['jpg', 'png', 'webp']) {
    const candidate = path.join(coversDir, `${bookId}.${ext}`);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function runFfmpegWithStdin(args: string[], inputBuffer: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 8192) stderr = stderr.slice(-8192);
    });
    proc.on('error', (err) => {
      reject(new Error(`ffmpeg could not start: ${err.message}`));
    });
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.trim().slice(-400)}`));
    });
    proc.stdin.on('error', () => {
      // Process may exit early on invalid input; close handler reports the error.
    });
    proc.stdin.end(inputBuffer);
  });
}

function buildMetadataArgs(opts: {
  title?: string;
  artist?: string;
  album?: string;
  track?: string;
  genre?: string;
}): string[] {
  const args: string[] = [];
  if (opts.title) args.push('-metadata', `title=${opts.title}`);
  if (opts.artist) args.push('-metadata', `artist=${opts.artist}`);
  if (opts.album) args.push('-metadata', `album=${opts.album}`);
  if (opts.track) args.push('-metadata', `track=${opts.track}`);
  args.push('-metadata', `genre=${opts.genre || 'Audiobook'}`);
  return args;
}

export async function encodePcmToM4b(opts: {
  pcmBuffer: Buffer;
  outputPath: string;
  sampleRate?: number;
  title?: string;
  artist?: string;
  album?: string;
  trackNumber?: number;
  totalTracks?: number;
  coverPath?: string | null;
  bitrate?: string;
}): Promise<{ bytes: number }> {
  const dir = path.dirname(opts.outputPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.tmp-${crypto.randomBytes(6).toString('hex')}.m4b`);
  const sampleRate = opts.sampleRate ?? 24000;
  const bitrate = opts.bitrate ?? DEFAULT_AUDIO_BITRATE;
  const track =
    opts.trackNumber !== undefined
      ? opts.totalTracks
        ? `${opts.trackNumber}/${opts.totalTracks}`
        : String(opts.trackNumber)
      : undefined;

  const metaArgs = buildMetadataArgs({
    title: opts.title,
    artist: opts.artist,
    album: opts.album,
    track,
    genre: 'Audiobook',
  });

  const hasCover = Boolean(opts.coverPath && fs.existsSync(opts.coverPath));
  const baseInputArgs = ['-y', '-f', 's16le', '-ar', String(sampleRate), '-ac', '1', '-i', 'pipe:0'];
  const encodeArgs = ['-c:a', 'aac', '-b:a', bitrate, '-movflags', '+faststart', '-f', 'ipod', ...metaArgs, tmpPath];

  try {
    if (hasCover && opts.coverPath) {
      try {
        await runFfmpegWithStdin(
          [
            ...baseInputArgs,
            '-i',
            opts.coverPath,
            '-map',
            '0:a',
            '-map',
            '1:v',
            '-c:v',
            'mjpeg',
            '-disposition:v',
            'attached_pic',
            ...encodeArgs,
          ],
          opts.pcmBuffer,
        );
      } catch {
        safeUnlink(tmpPath);
        await runFfmpegWithStdin([...baseInputArgs, ...encodeArgs], opts.pcmBuffer);
      }
    } else {
      await runFfmpegWithStdin([...baseInputArgs, ...encodeArgs], opts.pcmBuffer);
    }

    fs.renameSync(tmpPath, opts.outputPath);
    const stat = fs.statSync(opts.outputPath);
    return { bytes: stat.size };
  } catch (err) {
    safeUnlink(tmpPath);
    throw err;
  }
}

export async function convertAudioFileToM4b(opts: {
  inputPath: string;
  outputPath: string;
  title?: string;
  artist?: string;
  album?: string;
  trackNumber?: number;
  totalTracks?: number;
  coverPath?: string | null;
  bitrate?: string;
}): Promise<{ bytes: number }> {
  const dir = path.dirname(opts.outputPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.tmp-${crypto.randomBytes(6).toString('hex')}.m4b`);
  const bitrate = opts.bitrate ?? DEFAULT_AUDIO_BITRATE;
  const track =
    opts.trackNumber !== undefined
      ? opts.totalTracks
        ? `${opts.trackNumber}/${opts.totalTracks}`
        : String(opts.trackNumber)
      : undefined;

  const metaArgs = buildMetadataArgs({
    title: opts.title,
    artist: opts.artist,
    album: opts.album,
    track,
    genre: 'Audiobook',
  });

  const hasCover = Boolean(opts.coverPath && fs.existsSync(opts.coverPath));
  const encodeArgs = ['-c:a', 'aac', '-b:a', bitrate, '-movflags', '+faststart', '-f', 'ipod', ...metaArgs, tmpPath];

  try {
    if (hasCover && opts.coverPath) {
      try {
        await execFileAsync('ffmpeg', [
          '-y',
          '-i',
          opts.inputPath,
          '-i',
          opts.coverPath,
          '-map',
          '0:a',
          '-map',
          '1:v',
          '-c:v',
          'mjpeg',
          '-disposition:v',
          'attached_pic',
          ...encodeArgs,
        ]);
      } catch {
        safeUnlink(tmpPath);
        await execFileAsync('ffmpeg', ['-y', '-i', opts.inputPath, ...encodeArgs]);
      }
    } else {
      await execFileAsync('ffmpeg', ['-y', '-i', opts.inputPath, ...encodeArgs]);
    }
    fs.renameSync(tmpPath, opts.outputPath);
    const stat = fs.statSync(opts.outputPath);
    return { bytes: stat.size };
  } catch (err) {
    safeUnlink(tmpPath);
    throw err;
  }
}

export async function probeAudioDurationMs(filePath: string, fallbackSeconds = 0): Promise<number> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      filePath,
    ]);
    const seconds = Number.parseFloat(stdout.trim());
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.round(seconds * 1000);
    }
  } catch {
    // Fall back to stored duration below
  }
  return Math.max(0, Math.round(fallbackSeconds * 1000));
}

export async function mergeChaptersToM4b(opts: {
  chapters: Array<{ filePath: string; title: string; fallbackSeconds?: number }>;
  title: string;
  author: string;
  coverPath?: string | null;
  bitrate?: string;
}): Promise<{ outputPath: string; cleanup: () => void }> {
  if (opts.chapters.length === 0) {
    throw new Error('No chapter audio files available to merge.');
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliovox-m4b-'));
  const cleanup = () => {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  };

  try {
    const bitrate = opts.bitrate ?? DEFAULT_AUDIO_BITRATE;
    const normalizedInputs: Array<{ path: string; title: string; durationMs: number }> = [];

    for (let i = 0; i < opts.chapters.length; i++) {
      const ch = opts.chapters[i];
      const ext = path.extname(ch.filePath).toLowerCase();
      let inputPath = ch.filePath;
      if (ext !== '.m4b' && ext !== '.m4a') {
        const convertedPath = path.join(workDir, `part-${String(i + 1).padStart(3, '0')}.m4b`);
        await convertAudioFileToM4b({
          inputPath: ch.filePath,
          outputPath: convertedPath,
          bitrate,
        });
        inputPath = convertedPath;
      }
      const durationMs = await probeAudioDurationMs(inputPath, ch.fallbackSeconds ?? 0);
      normalizedInputs.push({ path: inputPath, title: ch.title, durationMs });
    }

    const concatListPath = path.join(workDir, 'concat.txt');
    const concatLines = normalizedInputs.map(
      (item) => `file '${item.path.replace(/'/g, "'\\''")}'`,
    );
    fs.writeFileSync(concatListPath, concatLines.join('\n') + '\n', 'utf8');

    const metadataPath = path.join(workDir, 'metadata.txt');
    const metaLines: string[] = [
      ';FFMETADATA1',
      `title=${escapeFfmetadataValue(opts.title)}`,
      `album=${escapeFfmetadataValue(opts.title)}`,
      `artist=${escapeFfmetadataValue(opts.author)}`,
      `album_artist=${escapeFfmetadataValue(opts.author)}`,
      'genre=Audiobook',
    ];
    let cursorMs = 0;
    for (const item of normalizedInputs) {
      const startMs = cursorMs;
      const endMs = cursorMs + Math.max(1, item.durationMs);
      cursorMs = endMs;
      metaLines.push('');
      metaLines.push('[CHAPTER]');
      metaLines.push('TIMEBASE=1/1000');
      metaLines.push(`START=${startMs}`);
      metaLines.push(`END=${endMs}`);
      metaLines.push(`title=${escapeFfmetadataValue(item.title)}`);
    }
    fs.writeFileSync(metadataPath, metaLines.join('\n') + '\n', 'utf8');

    const outputPath = path.join(workDir, 'audiobook.m4b');
    const hasCover = Boolean(opts.coverPath && fs.existsSync(opts.coverPath));
    const baseArgs = [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      concatListPath,
      '-i',
      metadataPath,
    ];

    const runMerge = async (withCover: boolean) => {
      const args = [...baseArgs];
      if (withCover && opts.coverPath) {
        args.push(
          '-i',
          opts.coverPath,
          '-map',
          '0:a',
          '-map',
          '2:v',
          '-map_metadata',
          '1',
          '-map_chapters',
          '1',
          '-c:a',
          'copy',
          '-c:v',
          'mjpeg',
          '-disposition:v',
          'attached_pic',
          '-movflags',
          '+faststart',
          '-f',
          'ipod',
          outputPath,
        );
      } else {
        args.push(
          '-map',
          '0:a',
          '-map_metadata',
          '1',
          '-map_chapters',
          '1',
          '-c:a',
          'copy',
          '-movflags',
          '+faststart',
          '-f',
          'ipod',
          outputPath,
        );
      }
      await execFileAsync('ffmpeg', args, { maxBuffer: 8 * 1024 * 1024 });
    };

    try {
      await runMerge(hasCover);
    } catch {
      safeUnlink(outputPath);
      if (hasCover) {
        try {
          await runMerge(false);
        } catch {
          safeUnlink(outputPath);
          // Re-encode fallback if stream copy fails across mismatched input parameters
          await execFileAsync(
            'ffmpeg',
            [
              ...baseArgs,
              '-map',
              '0:a',
              '-map_metadata',
              '1',
              '-map_chapters',
              '1',
              '-c:a',
              'aac',
              '-b:a',
              bitrate,
              '-movflags',
              '+faststart',
              '-f',
              'ipod',
              outputPath,
            ],
            { maxBuffer: 8 * 1024 * 1024 },
          );
        }
      } else {
        await execFileAsync(
          'ffmpeg',
          [
            ...baseArgs,
            '-map',
            '0:a',
            '-map_metadata',
            '1',
            '-map_chapters',
            '1',
            '-c:a',
            'aac',
            '-b:a',
            bitrate,
            '-movflags',
            '+faststart',
            '-f',
            'ipod',
            outputPath,
          ],
          { maxBuffer: 8 * 1024 * 1024 },
        );
      }
    }

    return { outputPath, cleanup };
  } catch (err) {
    cleanup();
    throw err;
  }
}
