/**
 * Mux voice/music onto an existing video without re-encoding picture.
 * Useful when a render came out silent, or the voiceover changed after
 * the picture was approved — re-rendering frames for an audio tweak is
 * the waste this avoids.
 */
import { access, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { runFfmpeg } from './ffmpeg.js';
import { missingFileError } from './errors.js';

/** Pure ffmpeg arg builder (unit-tested). */
export function buildMuxArgs(opts) {
  const {
    video, output, audio = [], duration, loudnorm = true,
  } = opts ?? {};
  if (!video) throw new TypeError('buildMuxArgs: video is required');
  if (!output) throw new TypeError('buildMuxArgs: output is required');
  if (!Array.isArray(audio) || audio.length === 0) {
    throw new TypeError('buildMuxArgs: at least one audio track is required');
  }
  const args = ['-y', '-i', video];
  for (const track of audio) {
    if (!track?.path) throw new TypeError('buildMuxArgs: every audio track needs a path');
    args.push('-i', track.path);
  }
  const filters = [];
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
  if (loudnorm) filters.push(`${audioOut}loudnorm=I=-14:TP=-1.5:LRA=11[a]`);
  else filters.push(`${audioOut}anull[a]`);

  args.push(
    '-filter_complex', filters.join(';'),
    '-map', '0:v', '-map', '[a]',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k',
  );
  if (duration) args.push('-t', String(duration));
  args.push('-movflags', '+faststart', output);
  return args;
}

/**
 * @param {object} opts {video, output, voice?, music?, voiceVolume?,
 *   musicVolume?, audio? (explicit track list, wins over voice/music),
 *   duration?, loudnorm?}
 */
export async function muxAudio(opts) {
  const {
    video, output, voice, music,
    voiceVolume = 1, musicVolume = 0.35,
    duration, loudnorm = true,
  } = opts ?? {};
  if (!video || !output) throw new TypeError('muxAudio: video and output are required');
  const audio = opts.audio ?? [
    ...(voice ? [{ path: voice, volume: voiceVolume }] : []),
    ...(music ? [{ path: music, volume: musicVolume }] : []),
  ];
  if (audio.length === 0) throw new TypeError('muxAudio: provide voice, music, or audio[]');
  await access(video).catch(() => { throw missingFileError('muxAudio: video file', video); });
  for (const track of audio) {
    await access(track.path).catch(() => { throw missingFileError('muxAudio: audio file', track.path); });
  }
  await mkdir(path.dirname(path.resolve(output)), { recursive: true });
  await runFfmpeg(buildMuxArgs({ video, output: path.resolve(output), audio, duration, loudnorm }));
  return { output: path.resolve(output), tracks: audio.length };
}
