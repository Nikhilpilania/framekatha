import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  segmentsToAss, segmentsToSrt, segmentWords, chunkPhrases,
  displayWidth, graphemes, hasDevanagari,
} from '../src/captions.js';
import { partitionRanges } from '../src/render.js';
import { evaluateQc } from '../src/qc.js';
import { buildMuxArgs } from '../src/mux.js';
import { listTemplates, getTemplate } from '../src/templates.js';
import { parseArgs } from '../src/cli.js';

test('Hinglish: graphemes count conjuncts as one unit', () => {
  // क्ष = क + ् + ष (3 code points, 1 grapheme cluster)
  assert.equal(graphemes('क्ष').length, 1);
  assert.equal(graphemes('pressure').length, 8);
  assert.ok(displayWidth('दाना') > displayWidth('dana') * 0.9);
  assert.ok(displayWidth('क्षत्रिय') < 'क्षत्रिय'.length); // not raw .length
});

test('Hinglish: mixed-script segments time and highlight correctly', () => {
  const segments = [
    { start: 0, end: 2, text: 'Popcorn एक pressure bomb है' },
    { start: 2, end: 4, text: 'दाने के अंदर steam बनती है' },
  ];
  assert.equal(hasDevanagari(segments), true);
  assert.equal(hasDevanagari([{ start: 0, end: 1, text: 'plain english' }]), false);

  const words = segmentWords(segments[0]);
  assert.deepEqual(words.map((w) => w.word), ['Popcorn', 'एक', 'pressure', 'bomb', 'है']);
  assert.equal(words[0].start, 0);
  assert.equal(words[words.length - 1].end, 2);
  for (let i = 1; i < words.length; i += 1) assert.equal(words[i].start, words[i - 1].end);

  const ass = segmentsToAss(segments);
  // Devanagari present -> Devanagari-capable font auto-selected.
  assert.match(ass, /Style: Cap,Noto Sans Devanagari,/);
  assert.match(ass, /दाने/);
  // Explicit font wins over auto-selection.
  assert.match(segmentsToAss(segments, { fontName: 'My Font' }), /Style: Cap,My Font,/);
  // Pure Latin keeps the default font.
  assert.match(segmentsToAss([{ start: 0, end: 1, text: 'hi there' }]), /Style: Cap,DejaVu Sans,/);

  const srt = segmentsToSrt(segments);
  assert.match(srt, /Popcorn एक pressure/);
});

test('Hinglish: long Devanagari phrases shrink to fit the caption line', () => {
  const words = segmentWords({ start: 0, end: 6, text: 'विश्वविद्यालय प्रशासनिक व्यवस्था' });
  const phrases = chunkPhrases(words, 3);
  // Three long words would overflow; phrases must split smaller.
  assert.ok(phrases.every((p) => p.length <= 2), JSON.stringify(phrases.map((p) => p.length)));
  assert.equal(phrases.flat().length, 3);
});

test('partitionRanges covers every frame exactly once, contiguous', () => {
  for (const [total, workers] of [[180, 1], [180, 4], [10, 3], [5, 9], [1, 4], [901, 7]]) {
    const ranges = partitionRanges(total, workers);
    assert.equal(ranges.length, Math.min(total, workers));
    assert.equal(ranges[0][0], 0);
    assert.equal(ranges[ranges.length - 1][1], total);
    for (let i = 1; i < ranges.length; i += 1) {
      assert.equal(ranges[i][0], ranges[i - 1][1], 'ranges must be contiguous');
    }
    const covered = ranges.reduce((sum, [a, b]) => sum + (b - a), 0);
    assert.equal(covered, total);
  }
  assert.deepEqual(partitionRanges(10, 3), [[0, 4], [4, 7], [7, 10]]);
  assert.throws(() => partitionRanges(0, 2), RangeError);
  assert.throws(() => partitionRanges(10, 0), RangeError);
});

const probe = (overrides = {}) => ({
  streams: [
    {
      codec_type: 'video', codec_name: 'h264', width: 1080, height: 1920,
      pix_fmt: 'yuv420p', avg_frame_rate: '30/1', ...overrides.video,
    },
    ...(overrides.noAudio ? [] : [{ codec_type: 'audio', codec_name: 'aac', channels: 2 }]),
  ],
  format: { duration: overrides.duration ?? '40.02' },
});

test('evaluateQc passes a good reel and fails bad ones per-check', () => {
  const good = evaluateQc(probe(), { loudness: -14.2, spec: { duration: 40, requireAudio: true } });
  assert.equal(good.pass, true);
  assert.equal(good.video.fps, 30);

  const landscape = evaluateQc(probe({ video: { width: 1920, height: 1080 } }), {});
  assert.equal(landscape.pass, false);
  assert.equal(landscape.checks.find((c) => c.name === 'vertical-aspect').pass, false);

  const silent = evaluateQc(probe({ noAudio: true }), { spec: { requireAudio: true } });
  assert.equal(silent.checks.find((c) => c.name === 'audio-stream').pass, false);

  const loud = evaluateQc(probe(), { loudness: -6, spec: {} });
  assert.equal(loud.checks.find((c) => c.name === 'loudness').pass, false);

  // Full-range yuvj420p (JPEG frame sequences) passes with the note.
  const fullRange = evaluateQc(probe({ video: { pix_fmt: 'yuvj420p' } }), {});
  assert.equal(fullRange.checks.find((c) => c.name === 'pix-fmt').pass, true);
});

test('buildMuxArgs copies picture, mixes audio, loudnorms', () => {
  const args = buildMuxArgs({
    video: 'in.mp4',
    output: 'out.mp4',
    audio: [{ path: 'voice.wav' }, { path: 'bed.wav', volume: 0.35 }],
    duration: 40,
  });
  assert.ok(args.includes('copy'));
  assert.match(args.join(' '), /amix=inputs=2/);
  assert.match(args.join(' '), /loudnorm=I=-14/);
  assert.throws(() => buildMuxArgs({ video: 'x', output: 'y', audio: [] }), TypeError);
});

test('templates exist, honour the seek contract, captions parse', () => {
  const templates = listTemplates();
  assert.deepEqual(templates.map((t) => t.id), ['explainer', 'kinetic', 'stats', 'before-after']);
  for (const t of templates) {
    assert.ok(existsSync(t.scenePath), t.scenePath);
    assert.ok(existsSync(t.captionsPath), t.captionsPath);
    const html = readFileSync(t.scenePath, 'utf8');
    assert.match(html, /window\.__seek/);
    assert.match(html, /window\.__ready = true/);
    assert.doesNotMatch(html, /requestAnimationFrame|Math\.random|Date\.now/);
    const segments = JSON.parse(readFileSync(t.captionsPath, 'utf8'));
    assert.ok(segments.length >= 3);
    for (const seg of segments) assert.ok(seg.end > seg.start && seg.end <= t.duration);
  }
  assert.throws(() => getTemplate('nope'), /unknown template/);
});

test('CLI parses --workers and --font', () => {
  const opts = parseArgs(['scene.html', '-o', 'x.mp4', '--duration', '6', '--workers', '4', '--font', 'Noto Sans Devanagari']);
  assert.equal(opts.workers, 4);
  assert.equal(opts.font, 'Noto Sans Devanagari');
});
