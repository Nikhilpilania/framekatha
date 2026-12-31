/**
 * Video QC: probe a rendered file and check it against vertical-reel
 * delivery specs. This is the "did the render actually come out right"
 * step an agent (or human) runs before posting — resolution, fps,
 * duration, codec, pixel format, audio presence and loudness.
 *
 * `evaluateQc` is pure (probe JSON in, checks out) so it is unit
 * tested without ffmpeg; `qcVideo` does the ffprobe/ffmpeg I/O.
 */
import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { missingBinaryError, missingFileError } from './errors.js';

export const DEFAULT_SPEC = {
  aspect: 'vertical', // height > width
  minWidth: 540,
  minHeight: 960,
  fps: 30,
  fpsTolerance: 1,
  duration: null, // expected seconds; null = any
  durationTolerance: 0.6,
  requireAudio: false,
  loudnessTarget: -14, // LUFS, what short-form platforms normalise to
  loudnessTolerance: 2.5,
  codec: 'h264',
  pixFmt: 'yuv420p',
};

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (c) => { stdout += c; });
    proc.stderr.on('data', (c) => { stderr += c; });
    proc.on('error', (err) => reject(missingBinaryError(cmd, err)));
    proc.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

function parseFps(stream) {
  const raw = stream?.avg_frame_rate ?? stream?.r_frame_rate;
  if (!raw) return null;
  const [num, den] = String(raw).split('/').map(Number);
  if (!den) return num || null;
  return num / den;
}

/**
 * Evaluate ffprobe JSON (+ optional loudness) against a spec.
 * @returns {{pass:boolean, checks:Array<{name:string, pass:boolean, detail:string}>,
 *   video:object|null, audio:object|null, duration:number|null}}
 */
export function evaluateQc(probe, { loudness = null, spec = {} } = {}) {
  const s = { ...DEFAULT_SPEC, ...spec };
  const streams = probe?.streams ?? [];
  const v = streams.find((st) => st.codec_type === 'video') ?? null;
  const a = streams.find((st) => st.codec_type === 'audio') ?? null;
  const duration = Number(probe?.format?.duration ?? v?.duration ?? NaN);
  const checks = [];
  const add = (name, pass, detail) => checks.push({ name, pass: Boolean(pass), detail });

  add('video-stream', v, v ? `${v.codec_name} ${v.width}x${v.height}` : 'no video stream found');
  if (v) {
    if (s.aspect === 'vertical') {
      add('vertical-aspect', v.height > v.width, `${v.width}x${v.height}`);
    }
    add('resolution', v.width >= s.minWidth && v.height >= s.minHeight,
      `${v.width}x${v.height} (min ${s.minWidth}x${s.minHeight})`);
    const fps = parseFps(v);
    add('fps', fps !== null && Math.abs(fps - s.fps) <= s.fpsTolerance,
      fps === null ? 'unknown' : `${fps.toFixed(2)} fps (target ${s.fps}±${s.fpsTolerance})`);
    if (s.codec) add('codec', v.codec_name === s.codec, `${v.codec_name} (want ${s.codec})`);
    if (s.pixFmt) {
      // yuvj420p is full-range yuv420p (what JPEG frame sequences
      // produce); platforms accept it, so it passes with a note.
      const ok = v.pix_fmt === s.pixFmt || (s.pixFmt === 'yuv420p' && v.pix_fmt === 'yuvj420p');
      add('pix-fmt', ok, `${v.pix_fmt} (want ${s.pixFmt})`);
    }
  }
  add('duration', Number.isFinite(duration)
    && (s.duration === null || Math.abs(duration - s.duration) <= s.durationTolerance),
  Number.isFinite(duration)
    ? `${duration.toFixed(2)}s${s.duration === null ? '' : ` (target ${s.duration}±${s.durationTolerance}s)`}`
    : 'unknown');
  if (s.requireAudio) add('audio-stream', a, a ? `${a.codec_name}` : 'no audio stream');
  if (a && loudness !== null && Number.isFinite(loudness)) {
    add('loudness', Math.abs(loudness - s.loudnessTarget) <= s.loudnessTolerance,
      `${loudness.toFixed(1)} LUFS (target ${s.loudnessTarget}±${s.loudnessTolerance})`);
  }

  return {
    pass: checks.every((c) => c.pass),
    checks,
    video: v ? {
      codec: v.codec_name, width: v.width, height: v.height,
      fps: parseFps(v), pixFmt: v.pix_fmt,
    } : null,
    audio: a ? { codec: a.codec_name, channels: a.channels ?? null } : null,
    duration: Number.isFinite(duration) ? duration : null,
    loudnessLufs: loudness,
  };
}

/** Measure integrated loudness (LUFS) with ffmpeg's loudnorm analysis. */
export async function measureLoudness(file, { ffmpegPath = 'ffmpeg' } = {}) {
  const { stderr } = await run(ffmpegPath, [
    '-i', file, '-vn', '-af', 'loudnorm=print_format=json', '-f', 'null', '-',
  ]);
  const match = stderr.match(/\{\s*"input_i"[\s\S]*?\}/);
  if (!match) return null;
  try {
    const value = Number(JSON.parse(match[0]).input_i);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Probe + QC a video file.
 * @param {string} file
 * @param {object} [opts] spec overrides (see DEFAULT_SPEC) plus
 *   {measureLoudness=true, ffprobePath, ffmpegPath}
 */
export async function qcVideo(file, opts = {}) {
  if (!file) throw new TypeError('qcVideo: file is required');
  await access(file).catch(() => { throw missingFileError('qcVideo: video file', file); });
  const { measureLoudness: wantLoudness = true, ffprobePath = 'ffprobe', ffmpegPath, ...spec } = opts;
  const { code, stdout, stderr } = await run(ffprobePath, [
    '-v', 'error', '-show_streams', '-show_format', '-of', 'json', file,
  ]);
  if (code !== 0) throw new Error(`ffprobe could not read ${file} (is it a valid video?):\n${stderr.slice(-500)}`);
  const probe = JSON.parse(stdout);
  const hasAudio = (probe.streams ?? []).some((st) => st.codec_type === 'audio');
  const loudness = wantLoudness && hasAudio
    ? await measureLoudness(file, { ffmpegPath })
    : null;
  return { file, ...evaluateQc(probe, { loudness, spec }) };
}
