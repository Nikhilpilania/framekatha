/**
 * framekatha CLI.
 *
 *   framekatha scene.html -o reel.mp4 --duration 40 --captions segments.json \
 *     --audio voice.wav --music bed.wav --music-volume 0.35
 *   framekatha captions segments.json -o captions.ass [--format srt]
 *
 * `parseArgs` is pure and unit-tested; `main` does the I/O.
 */
import { access, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { renderReel } from './render.js';
import { segmentsToAss, segmentsToSrt, CAPTION_PRESETS } from './captions.js';
import { buildEncodeArgs, formatCommand } from './ffmpeg.js';
import { parseSegmentsJson, missingFileError } from './errors.js';

export const HELP = `framekatha — deterministic Three.js/WebGL/canvas scenes -> vertical MP4

Usage:
  framekatha <scene.html|url> -o <out.mp4> --duration <seconds> [options]
  framekatha captions <segments.json> -o <out.ass|out.srt> [options]
  framekatha qc <video.mp4> [--duration <sec>]   check a render against reel specs
  framekatha doctor                              check Node/ffmpeg/Chromium/fonts, with fixes
  framekatha init [dir] [--force]                scaffold a starter reel project
  framekatha templates                           list bundled starter templates
  framekatha mcp                                 run the MCP server (stdio) for AI agents

Your scene must expose:
  window.__ready = true        once assets are loaded
  window.__seek = (t) => {...} draw the scene at exactly t seconds (synchronously)

Render options:
  -o, --out <file>        output MP4 (required)
      --duration <sec>    clip length in seconds (required)
      --width <px>        output width   (default 1080)
      --height <px>       output height  (default 1920)
      --fps <n>           frames per second (default 30)
      --scale <n>         supersampling factor, e.g. 1.5 (default 1)
      --captions <file>   caption segments JSON to burn in (word-highlighted)
      --caption-preset <name>  safe-area margins: reels|tiktok|shorts|none
      --audio <file>      voice/main audio track
      --audio-volume <n>  voice volume multiplier (default 1)
      --music <file>      background music track
      --music-volume <n>  music volume multiplier (default 0.35)
      --no-loudnorm       skip -14 LUFS loudness normalisation
      --crf <n>           x264 quality, lower is better (default 17)
      --preset <name>     x264 preset (default medium)
      --seek <name>       seek function global (default: __seek or __render)
      --no-ready-wait     don't wait for window.__ready
      --frames-dir <dir>  write frames here and keep them
      --workers <n>       parallel pages rendering frame ranges (default 1)
      --dry-run           validate inputs and print the ffmpeg command without rendering
  -h, --help              show this help
  -v, --version           show version

Caption options:
  -o, --out <file>        output .ass or .srt (required)
      --format <ass|srt>  default: from output extension, else ass
      --width/--height    PlayRes for ASS (default 1080x1920)
      --no-highlight      plain phrases, no active-word highlight
      --font <name>       caption font (default: auto; Devanagari-aware)
      --caption-preset <name>  safe-area margins: reels|tiktok|shorts|none
                          (--preset <name> also works here; in render mode
                          --preset is the x264 preset unless the value is
                          a caption preset name)
`;

const VALUE_FLAGS = {
  '-o': 'out', '--out': 'out',
  '--duration': 'duration', '--width': 'width', '--height': 'height',
  '--fps': 'fps', '--scale': 'scale', '--captions': 'captions',
  '--audio': 'audio', '--audio-volume': 'audioVolume',
  '--music': 'music', '--music-volume': 'musicVolume',
  '--crf': 'crf', '--preset': 'preset', '--seek': 'seek',
  '--frames-dir': 'framesDir', '--format': 'format', '--workers': 'workers', '--font': 'font',
  '--caption-preset': 'captionPreset',
};
const BOOL_FLAGS = {
  '--no-loudnorm': 'noLoudnorm', '--no-ready-wait': 'noReadyWait',
  '--no-highlight': 'noHighlight', '--dry-run': 'dryRun', '--force': 'force',
  '-h': 'help', '--help': 'help', '-v': 'version', '--version': 'version',
};
const NUMERIC = new Set(['duration', 'width', 'height', 'fps', 'scale', 'audioVolume', 'musicVolume', 'crf', 'workers']);

export function parseArgs(argv) {
  const opts = { positional: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg in BOOL_FLAGS) {
      opts[BOOL_FLAGS[arg]] = true;
    } else if (arg in VALUE_FLAGS) {
      const key = VALUE_FLAGS[arg];
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`flag ${arg} needs a value`);
      }
      i += 1;
      if (NUMERIC.has(key)) {
        const num = Number(value);
        if (!Number.isFinite(num)) throw new Error(`flag ${arg} needs a number, got "${value}"`);
        opts[key] = num;
      } else {
        opts[key] = value;
      }
    } else if (arg.startsWith('-')) {
      throw new Error(`unknown flag: ${arg} (see --help)`);
    } else {
      opts.positional.push(arg);
    }
  }
  return opts;
}

async function readSegments(file) {
  const text = await readFile(file, 'utf8').catch(() => {
    throw missingFileError('captions file', file);
  });
  return parseSegmentsJson(text, file);
}

async function assertReadable(file, label) {
  try {
    await access(file);
  } catch {
    throw missingFileError(label, file);
  }
}

/** Build the exact ffmpeg command a render would run, using a stable frames folder. */
export function buildDryRunCommand({
  output, duration, fps = 30, captions, audio = [], loudnorm = true,
  crf = 17, preset = 'medium', framesDir,
}) {
  const frames = framesDir ? path.resolve(framesDir) : path.join(tmpdir(), 'framekatha-frames');
  const args = buildEncodeArgs({
    framesPattern: path.join(frames, 'f_%05d.jpg'),
    fps,
    output: path.resolve(output),
    duration,
    ...(captions?.length ? { captionsPath: path.join(frames, 'captions.ass') } : {}),
    audio,
    loudnorm,
    crf,
    preset,
  });
  return formatCommand(args);
}

/** Caption preset from --caption-preset, or --preset when its value is a preset name. */
export function captionPresetFromOpts(opts) {
  if (opts.captionPreset) return opts.captionPreset;
  if (opts.preset && opts.preset.toLowerCase() in CAPTION_PRESETS) return opts.preset;
  return undefined;
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help || argv.length === 0) {
    console.log(HELP);
    return;
  }
  if (opts.version) {
    const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    console.log(pkg.version);
    return;
  }

  if (opts.positional[0] === 'mcp') {
    const { startMcpServer } = await import('./mcp.js');
    await startMcpServer();
    return;
  }

  if (opts.positional[0] === 'doctor') {
    const { runDoctor, formatDoctorReport } = await import('./doctor.js');
    const report = await runDoctor();
    console.log(formatDoctorReport(report));
    if (!report.pass) process.exitCode = 1;
    return;
  }

  if (opts.positional[0] === 'init') {
    const { initProject } = await import('./init.js');
    const dir = opts.positional[1] ?? 'my-reel';
    const { dir: target, files } = await initProject(dir, { force: Boolean(opts.force) });
    console.log(`created ${target} (${files.join(', ')})`);
    console.log('next:');
    console.log(`  cd ${dir}`);
    console.log('  npx framekatha scene.html -o reel.mp4 --duration 6 --captions captions.json');
    console.log('  npx framekatha qc reel.mp4 --duration 6');
    return;
  }

  if (opts.positional[0] === 'templates') {
    const { listTemplates } = await import('./templates.js');
    for (const t of listTemplates()) {
      console.log(`${t.id}\t${t.name} (${t.duration}s) — ${t.scenePath}`);
    }
    return;
  }

  if (opts.positional[0] === 'qc') {
    const [, input] = opts.positional;
    if (!input) throw new Error('usage: framekatha qc <video.mp4> [--duration <sec>]');
    const { qcVideo } = await import('./qc.js');
    const report = await qcVideo(input, {
      ...(opts.duration ? { duration: opts.duration } : {}),
      ...(opts.fps ? { fps: opts.fps } : {}),
    });
    for (const check of report.checks) {
      console.log(`${check.pass ? 'PASS' : 'FAIL'}  ${check.name}: ${check.detail}`);
    }
    console.log(report.pass ? 'QC: PASS' : 'QC: FAIL');
    if (!report.pass) process.exitCode = 1;
    return;
  }

  if (opts.positional[0] === 'captions') {
    const [, input] = opts.positional;
    if (!input || !opts.out) throw new Error('usage: framekatha captions <segments.json> -o <out.ass|out.srt>');
    const format = opts.format ?? (opts.out.endsWith('.srt') ? 'srt' : 'ass');
    if (!['ass', 'srt'].includes(format)) throw new Error(`--format must be ass or srt, got "${format}"`);
    const segments = await readSegments(input);
    const text = format === 'srt'
      ? segmentsToSrt(segments)
      : segmentsToAss(segments, {
        width: opts.width ?? 1080, height: opts.height ?? 1920,
        highlight: !opts.noHighlight,
        ...(captionPresetFromOpts(opts) ? { preset: captionPresetFromOpts(opts) } : {}),
        ...(opts.font ? { fontName: opts.font } : {}),
      });
    await writeFile(opts.out, text);
    console.log(`wrote ${opts.out} (${segments.length} segments, ${format})`);
    return;
  }

  const [input] = opts.positional;
  if (!input) throw new Error('missing scene file/URL (see --help)');
  if (!opts.out) throw new Error('missing -o/--out <file.mp4>');
  if (!(opts.duration > 0)) throw new Error('missing --duration <seconds>');

  const audio = [];
  if (opts.audio) audio.push({ path: opts.audio, volume: opts.audioVolume ?? 1 });
  if (opts.music) audio.push({ path: opts.music, volume: opts.musicVolume ?? 0.35 });

  const captions = opts.captions ? await readSegments(opts.captions) : undefined;
  if (opts.dryRun) {
    if (!/^https?:\/\//.test(input)) await assertReadable(input, 'scene file');
    for (const track of audio) await assertReadable(track.path, 'audio file');
    console.log(buildDryRunCommand({
      output: opts.out,
      duration: opts.duration,
      fps: opts.fps ?? 30,
      captions,
      audio,
      loudnorm: !opts.noLoudnorm,
      crf: opts.crf ?? 17,
      preset: opts.preset ?? 'medium',
      framesDir: opts.framesDir,
    }));
    return;
  }

  const started = Date.now();
  let lastPct = -1;
  const result = await renderReel({
    input,
    output: opts.out,
    duration: opts.duration,
    width: opts.width ?? 1080,
    height: opts.height ?? 1920,
    fps: opts.fps ?? 30,
    scale: opts.scale ?? 1,
    seekFunction: opts.seek,
    readyTimeoutMs: opts.noReadyWait ? 0 : 60000,
    captions,
    captionOptions: {
      ...(opts.font ? { fontName: opts.font } : {}),
      ...(captionPresetFromOpts(opts) ? { preset: captionPresetFromOpts(opts) } : {}),
    },
    audio,
    loudnorm: !opts.noLoudnorm,
    crf: opts.crf ?? 17,
    preset: (opts.preset && !(opts.preset.toLowerCase() in CAPTION_PRESETS)) ? opts.preset : 'medium',
    framesDir: opts.framesDir,
    keepFrames: Boolean(opts.framesDir),
    workers: opts.workers ?? 1,
    onProgress: ({ frame, total }) => {
      const pct = Math.floor((frame / total) * 100);
      if (pct !== lastPct && pct % 10 === 0) {
        lastPct = pct;
        console.log(`  frame ${frame}/${total} (${pct}%)`);
      }
    },
  });
  console.log(`done: ${result.output} (${result.frames} frames, ${((Date.now() - started) / 1000).toFixed(1)}s)`);
}
