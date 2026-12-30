import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, buildDryRunCommand } from '../src/cli.js';
import { buildEncodeArgs, escapeFilterPath, formatCommand, shellQuote } from '../src/ffmpeg.js';
import { frameCount, frameTime, frameTimes } from '../src/time.js';

test('frame timing is exact and wall-clock free', () => {
  assert.equal(frameCount(40, 30), 1200);
  assert.equal(frameCount(0.5, 30), 15);
  assert.equal(frameTime(0, 30), 0);
  assert.equal(frameTime(30, 30), 1);
  assert.deepEqual(frameTimes(1, 4), [0, 0.25, 0.5, 0.75]);
  assert.throws(() => frameCount(0, 30), RangeError);
  assert.throws(() => frameTime(-1, 30), RangeError);
});

test('parseArgs reads a full render command', () => {
  const opts = parseArgs([
    'scene.html', '-o', 'out.mp4', '--duration', '40', '--fps', '30',
    '--captions', 'seg.json', '--audio', 'vo.wav', '--music', 'bed.wav',
    '--music-volume', '0.35', '--no-loudnorm', '--scale', '1.5',
  ]);
  assert.deepEqual(opts.positional, ['scene.html']);
  assert.equal(opts.out, 'out.mp4');
  assert.equal(opts.duration, 40);
  assert.equal(opts.musicVolume, 0.35);
  assert.equal(opts.noLoudnorm, true);
  assert.equal(opts.scale, 1.5);
});

test('parseArgs reads --dry-run as a boolean render flag', () => {
  const opts = parseArgs(['scene.html', '-o', 'out.mp4', '--duration', '6', '--dry-run']);
  assert.equal(opts.dryRun, true);
  assert.equal(parseArgs(['scene.html', '-o', 'out.mp4', '--duration', '6']).dryRun, undefined);
});

test('dry-run command matches the render encode args', () => {
  const command = buildDryRunCommand({
    output: 'out.mp4', duration: 6, fps: 24,
    captions: [{ start: 0, end: 1, text: 'hi' }],
    audio: [{ path: 'voice.wav' }],
    framesDir: '/tmp/frames',
  });
  assert.match(command, /^ffmpeg -y -framerate 24 -i \/tmp\/frames\/f_%05d\.jpg -i voice\.wav/);
  assert.match(command, /ass=\/tmp\/frames\/captions\.ass,fps=24,format=yuv420p/);
  assert.match(command, /-t 6 -c:v libx264 -preset medium -crf 17 -c:a aac -b:a 160k -movflags \+faststart \/.*out\.mp4$/);
  assert.ok(!command.includes('\n'));
});

test('formatCommand quotes spaces and shell metacharacters', () => {
  assert.equal(shellQuote('plain-1.mp4'), 'plain-1.mp4');
  assert.equal(shellQuote('a b.mp4'), "'a b.mp4'");
  assert.equal(shellQuote("it's.mp4"), "'it'\\''s.mp4'");
  assert.equal(formatCommand(['-i', 'a b.mp4']), "ffmpeg -i 'a b.mp4'");
});

test('parseArgs rejects unknown flags, missing values, bad numbers', () => {
  assert.throws(() => parseArgs(['--bogus']), /unknown flag/);
  assert.throws(() => parseArgs(['-o']), /needs a value/);
  assert.throws(() => parseArgs(['--duration', 'soon']), /needs a number/);
  assert.throws(() => parseArgs(['--duration', '--fps', '30']), /needs a value/);
});

test('buildEncodeArgs: captions + voice + music + loudnorm', () => {
  const args = buildEncodeArgs({
    framesPattern: '/tmp/f_%05d.jpg', fps: 30, output: 'out.mp4', duration: 40,
    captionsPath: '/tmp/captions.ass',
    audio: [{ path: 'vo.wav', volume: 1.2 }, { path: 'bed.wav', volume: 0.35 }],
  });
  const joined = args.join(' ');
  assert.match(joined, /-framerate 30 -i \/tmp\/f_%05d\.jpg -i vo\.wav -i bed\.wav/);
  assert.match(joined, /ass=\/tmp\/captions\.ass,fps=30,format=yuv420p/);
  assert.match(joined, /volume=1\.2,apad=whole_dur=40/);
  assert.match(joined, /amix=inputs=2:duration=first:normalize=0/);
  assert.match(joined, /loudnorm=I=-14:TP=-1\.5:LRA=11/);
  assert.match(joined, /-t 40 -c:v libx264 -preset medium -crf 17 -c:a aac/);
  assert.equal(args[args.length - 1], 'out.mp4');
});

test('buildEncodeArgs: silent video has no audio mapping', () => {
  const args = buildEncodeArgs({ framesPattern: 'f_%05d.jpg', fps: 24, output: 'o.mp4' });
  assert.ok(!args.join(' ').includes('[a]'));
  assert.ok(!args.includes('-c:a'));
  assert.throws(() => buildEncodeArgs({ fps: 30, output: 'o.mp4' }), TypeError);
  assert.throws(() => buildEncodeArgs({ framesPattern: 'f', fps: 0, output: 'o.mp4' }), RangeError);
});

test('escapeFilterPath escapes ffmpeg filter metacharacters', () => {
  assert.equal(escapeFilterPath("C:\\a,b;c[d]'e.ass"), "C\\:\\\\a\\,b\\;c\\[d\\]\\'e.ass");
});
