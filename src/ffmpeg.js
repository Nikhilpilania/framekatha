/**
 * ffmpeg encoding: frame sequence (+ optional burned captions, voice,
 * music) -> H.264/AAC MP4 with faststart, the shape every short-form
 * platform accepts.
 *
 * `buildEncodeArgs` is a pure function so the exact command can be
 * unit-tested and inspected (`--dry-run` in the CLI prints it).
 */
import { spawn } from 'node:child_process';
import { missingBinaryError } from './errors.js';

/** Escape a path for use inside an ffmpeg filter argument (ass=...). */
export function escapeFilterPath(path) {
  return String(path)
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

/**
 * @param {object} opts
 * @param {string} opts.framesPattern e.g. "/tmp/x/f_%05d.jpg"
 * @param {number} opts.fps
 * @param {string} opts.output MP4 path
 * @param {number} [opts.duration] seconds; trims/pads audio to match
 * @param {string} [opts.captionsPath] .ass file to burn in
 * @param {Array<{path:string, volume?:number}>} [opts.audio] voice first, music second
 * @param {boolean} [opts.loudnorm=true] EBU R128 loudness normalisation (-14 LUFS)
 * @param {number} [opts.crf=17]
 * @param {string} [opts.preset='medium']
 */
export function buildEncodeArgs(opts) {
  const {
    framesPattern, fps, output, duration,
    captionsPath, audio = [], loudnorm = true, crf = 17, preset = 'medium',
  } = opts;
  if (!framesPattern) throw new TypeError('buildEncodeArgs: framesPattern is required');
  if (!output) throw new TypeError('buildEncodeArgs: output is required');
  if (!(fps > 0)) throw new RangeError(`buildEncodeArgs: fps must be > 0, got ${fps}`);

  const args = ['-y', '-framerate', String(fps), '-i', framesPattern];
  for (const track of audio) args.push('-i', track.path);

  const videoChain = [
    ...(captionsPath ? [`ass=${escapeFilterPath(captionsPath)}`] : []),
    `fps=${fps}`,
    'format=yuv420p',
  ].join(',');
  const filters = [`[0:v]${videoChain}[v]`];

  if (audio.length > 0) {
    const labels = audio.map((track, i) => {
      const volume = track.volume ?? 1;
      const pad = duration ? `,apad=whole_dur=${duration}` : '';
      filters.push(`[${i + 1}:a]volume=${volume}${pad}[a${i}]`);
      return `[a${i}]`;
    });
    let audioOut = labels[0];
    if (audio.length > 1) {
      filters.push(`${labels.join('')}amix=inputs=${audio.length}:duration=first:normalize=0[amix]`);
      audioOut = '[amix]';
    }
    if (loudnorm) {
      filters.push(`${audioOut}loudnorm=I=-14:TP=-1.5:LRA=11[a]`);
    } else if (audioOut !== '[a]') {
      filters.push(`${audioOut}anull[a]`);
    }
  }

  args.push('-filter_complex', filters.join(';'), '-map', '[v]');
  if (audio.length > 0) args.push('-map', '[a]');
  if (duration) args.push('-t', String(duration));
  args.push(
    '-c:v', 'libx264', '-preset', preset, '-crf', String(crf),
    ...(audio.length > 0 ? ['-c:a', 'aac', '-b:a', '160k'] : []),
    '-movflags', '+faststart',
    output,
  );
  return args;
}

/** Quote one argument for display in a shell command line. */
export function shellQuote(value) {
  const text = String(value);
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}

/** Join ffmpeg args into a copy-pasteable shell command string. */
export function formatCommand(args, { executable = 'ffmpeg' } = {}) {
  return [executable, ...args].map(shellQuote).join(' ');
}

/** Run ffmpeg with the given args; rejects with the tail of stderr on failure. */
export function runFfmpeg(args, { ffmpegPath = 'ffmpeg' } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (chunk) => { stderr += chunk; });
    proc.on('error', (err) => reject(missingBinaryError(ffmpegPath, err)));
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}. Last output:\n${stderr.split('\n').slice(-25).join('\n')}\nHint: run \`framekatha doctor\` to check ffmpeg/fonts, and check input paths exist.`));
    });
  });
}
