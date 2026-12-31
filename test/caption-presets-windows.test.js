import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { segmentsToAss, CAPTION_PRESETS, resolveCaptionPreset } from '../src/captions.js';
import { escapeFilterPath, buildEncodeArgs, formatCommand } from '../src/ffmpeg.js';
import { parseArgs, captionPresetFromOpts } from '../src/cli.js';

const seg = [{ start: 0, end: 1, text: 'hello world' }];
const styleLine = (ass) => ass.split('\n').find((l) => l.startsWith('Style:'));

test('caption presets: safe-area margins land in the ASS style', () => {
  for (const [name, preset] of Object.entries(CAPTION_PRESETS)) {
    const line = styleLine(segmentsToAss(seg, { preset: name }));
    assert.ok(line.includes(`,2,${preset.marginL},${preset.marginR},${preset.marginV},1`),
      `${name}: ${line}`);
  }
  // TikTok UI eats more bottom/right than Shorts.
  assert.ok(CAPTION_PRESETS.tiktok.marginV > CAPTION_PRESETS.shorts.marginV);
  assert.ok(CAPTION_PRESETS.tiktok.marginR > CAPTION_PRESETS.reels.marginR);
});

test('caption presets: scale with PlayRes and explicit margins win', () => {
  const half = styleLine(segmentsToAss(seg, { preset: 'reels', width: 540, height: 960 }));
  assert.ok(half.includes(',2,24,84,235,1'), half);
  const explicit = styleLine(segmentsToAss(seg, { preset: 'reels', marginV: 99 }));
  assert.ok(explicit.includes(',99,1'), explicit);
  assert.throws(() => resolveCaptionPreset('myspace'), /unknown caption preset/);
  assert.deepEqual(resolveCaptionPreset(undefined), {});
});

test('cli: --caption-preset parses; --preset alias only for preset names', () => {
  assert.equal(captionPresetFromOpts(parseArgs(['captions', 'x.json', '--preset', 'tiktok'])), 'tiktok');
  assert.equal(captionPresetFromOpts(parseArgs(['s.html', '--preset', 'fast'])), undefined);
  assert.equal(
    captionPresetFromOpts(parseArgs(['s.html', '--caption-preset', 'reels', '--preset', 'fast'])),
    'reels',
  );
});

// --- Windows path handling (issue #4): simulated win32 paths, no Windows needed ---

test('windows: drive-letter + backslash caption path escapes for ffmpeg filter', () => {
  const winPath = 'C:\\Users\\Nikhil\\My Reels\\captions.ass';
  const escaped = escapeFilterPath(winPath);
  // Backslashes doubled, drive colon escaped, spaces are fine unescaped
  // inside a filter arg (the whole -filter_complex is one argv entry).
  assert.equal(escaped, 'C\\:\\\\Users\\\\Nikhil\\\\My Reels\\\\captions.ass');
  assert.ok(!/(^|[^\\]):/.test(escaped.replace('C\\:', '')), 'no unescaped colon');
});

test('windows: UNC, apostrophe, brackets, commas, semicolons escape', () => {
  assert.equal(
    escapeFilterPath("\\\\server\\share\\it's [final],v2;done.ass"),
    "\\\\\\\\server\\\\share\\\\it\\'s \\[final\\]\\,v2\\;done.ass",
  );
});

test('windows: buildEncodeArgs keeps win32 paths as single argv entries', () => {
  const frames = path.win32.join('C:\\Users\\Nikhil\\AppData\\Local\\Temp', 'f_%05d.jpg');
  const captions = path.win32.join('D:\\reels\\jan', 'captions.ass');
  const output = path.win32.join('D:\\reels\\jan', 'out put.mp4');
  const args = buildEncodeArgs({ framesPattern: frames, fps: 30, output, duration: 6, captionsPath: captions });
  assert.ok(args.includes(frames), 'frames pattern untouched as argv');
  assert.equal(args[args.length - 1], output);
  const filter = args[args.indexOf('-filter_complex') + 1];
  assert.ok(filter.startsWith('[0:v]ass=D\\:\\\\reels\\\\jan\\\\captions.ass,fps=30'), filter);
  // Display form quotes the spaced output path.
  assert.match(formatCommand(args), /'D:\\reels\\jan\\out put\.mp4'/);
});

test('windows: relative win32-style path with forward slashes also escapes colon', () => {
  assert.equal(escapeFilterPath('C:/reels/captions.ass'), 'C\\:/reels/captions.ass');
});
