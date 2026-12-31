import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkNodeVersion, parseToolVersion, formatDoctorReport } from '../src/doctor.js';
import { initProject, SCAFFOLD_CAPTIONS } from '../src/init.js';
import { parseSegmentsJson, missingBinaryError, missingFileError, ffmpegInstallHint } from '../src/errors.js';
import { parseArgs } from '../src/cli.js';

test('doctor: node version check passes/fails with fix', () => {
  assert.equal(checkNodeVersion('v20.11.0').status, 'pass');
  const old = checkNodeVersion('v16.0.0');
  assert.equal(old.status, 'fail');
  assert.match(old.fix, /nodejs\.org/);
});

test('doctor: parses ffmpeg/ffprobe versions', () => {
  assert.equal(parseToolVersion('ffmpeg version 6.1.1 Copyright'), '6.1.1');
  assert.equal(parseToolVersion('ffprobe version 7.0-static'), '7.0-static');
  assert.equal(parseToolVersion('nope'), null);
});

test('doctor: report shows fixes and verdict', () => {
  const text = formatDoctorReport({
    pass: false,
    checks: [{ name: 'ffmpeg', status: 'fail', detail: 'not found', fix: 'install it' }],
  });
  assert.match(text, /FAIL {2}ffmpeg/);
  assert.match(text, /fix: install it/);
});

test('init: scaffolds a renderable project and refuses overwrite', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'fk-init-'));
  try {
    const dir = path.join(base, 'my-reel');
    const { files } = await initProject(dir);
    assert.deepEqual(files.sort(), ['README.md', 'captions.json', 'scene.html']);
    const scene = await readFile(path.join(dir, 'scene.html'), 'utf8');
    assert.match(scene, /window\.__seek/);
    assert.match(scene, /window\.__ready = true/);
    const captions = JSON.parse(await readFile(path.join(dir, 'captions.json'), 'utf8'));
    assert.deepEqual(captions, SCAFFOLD_CAPTIONS);
    await assert.rejects(() => initProject(dir), /refusing to overwrite/);
    await initProject(dir, { force: true }); // force works
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('errors: bad captions JSON reports line/column context', () => {
  assert.throws(
    () => parseSegmentsJson('[\n {"start":0,"end":2,"text":"hi",}\n]', 'caps.json'),
    /caps\.json: invalid JSON[\s\S]*line 2/,
  );
  assert.throws(() => parseSegmentsJson('{"nope":1}', 'caps.json'), /expected a JSON array/);
  assert.throws(() => parseSegmentsJson('[]', 'caps.json'), /empty/);
  assert.throws(
    () => parseSegmentsJson('[{"start":2,"end":1,"text":"x"}]', 'caps.json'),
    /segment 1 needs end > start/,
  );
  assert.throws(
    () => parseSegmentsJson('[{"start":0,"end":1}]', 'caps.json'),
    /needs "text"/,
  );
  assert.equal(parseSegmentsJson('{"segments":[{"start":0,"end":1,"text":"x"}]}').length, 1);
});

test('errors: missing binary/file messages are actionable', () => {
  const err = missingBinaryError('ffmpeg', Object.assign(new Error('spawn'), { code: 'ENOENT' }), 'win32');
  assert.match(err.message, /winget install Gyan\.FFmpeg/);
  assert.match(err.message, /framekatha doctor/);
  assert.match(ffmpegInstallHint('darwin'), /brew install ffmpeg/);
  assert.match(missingFileError('scene file', 'nope.html').message, /looked at:/);
});

test('cli: parses init --force', () => {
  const opts = parseArgs(['init', 'my-reel', '--force']);
  assert.deepEqual(opts.positional, ['init', 'my-reel']);
  assert.equal(opts.force, true);
});
