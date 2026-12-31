/**
 * Friendly, actionable errors. The audience is often an AI agent or a
 * first-time user staring at a stack trace: say what is wrong, where,
 * and the exact next step. Pure helpers, unit-tested.
 */
import path from 'node:path';

/** Install instructions for ffmpeg per platform. */
export function ffmpegInstallHint(platform = process.platform) {
  if (platform === 'win32') {
    return 'Install ffmpeg: winget install Gyan.FFmpeg  (or download from https://ffmpeg.org/download.html), '
      + 'then open a NEW terminal so PATH refreshes. Verify with: ffmpeg -version';
  }
  if (platform === 'darwin') {
    return 'Install ffmpeg: brew install ffmpeg. Verify with: ffmpeg -version';
  }
  return 'Install ffmpeg: sudo apt install ffmpeg  (Debian/Ubuntu) or your distro package manager. '
    + 'Verify with: ffmpeg -version';
}

/** Error for a missing input file, with cwd context so relative paths are debuggable. */
export function missingFileError(label, file) {
  const resolved = path.resolve(String(file));
  return new Error(
    `${label} not found: ${file}\n`
    + `  looked at: ${resolved}\n`
    + `  current directory: ${process.cwd()}\n`
    + '  Check the path (relative paths start from the current directory), '
    + 'or run `framekatha init my-reel` to scaffold a starter project.',
  );
}

/** Wrap a spawn ENOENT for ffmpeg/ffprobe with install instructions. */
export function missingBinaryError(binary, err, platform = process.platform) {
  if (err?.code === 'ENOENT') {
    return new Error(
      `${binary} not found on PATH — framekatha needs it to encode/probe video.\n`
      + `  ${ffmpegInstallHint(platform)}\n`
      + '  Run `framekatha doctor` to check your whole setup.',
    );
  }
  return new Error(`could not start ${binary}: ${err?.message ?? err}`);
}

/**
 * Parse caption segments JSON with line/column context on syntax errors.
 * Accepts a bare array or {segments:[...]}. Validates shape per segment
 * so "segment 3 has end <= start" beats a downstream crash.
 */
export function parseSegmentsJson(text, file = 'captions.json') {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    const posMatch = /position (\d+)/.exec(err.message);
    let where = '';
    if (posMatch) {
      const pos = Number(posMatch[1]);
      const before = text.slice(0, pos);
      const line = before.split('\n').length;
      const col = pos - before.lastIndexOf('\n');
      const lineText = text.split('\n')[line - 1] ?? '';
      where = `\n  at line ${line}, column ${col}:\n    ${lineText.trim()}\n    ${' '.repeat(Math.max(0, col - 1))}^`;
    }
    throw new Error(
      `${file}: invalid JSON — ${err.message}${where}\n`
      + '  Expected: [{"start":0,"end":2,"text":"Hello"}] (seconds, end > start).',
    );
  }
  const segments = Array.isArray(parsed) ? parsed : parsed?.segments;
  if (!Array.isArray(segments)) {
    throw new Error(
      `${file}: expected a JSON array of segments (or {"segments":[...]}), got `
      + `${parsed === null ? 'null' : typeof parsed}.\n`
      + '  Example: [{"start":0,"end":2,"text":"Hello world"}]',
    );
  }
  if (segments.length === 0) {
    throw new Error(`${file}: segments array is empty — add at least one {"start","end","text"} segment.`);
  }
  segments.forEach((seg, i) => {
    const at = `${file}: segment ${i + 1}`;
    if (seg == null || typeof seg !== 'object') throw new Error(`${at} must be an object, got ${seg}`);
    if (!(Number.isFinite(seg.start) && Number.isFinite(seg.end))) {
      throw new Error(`${at} needs numeric "start" and "end" in seconds, got start=${seg.start} end=${seg.end}`);
    }
    if (!(seg.end > seg.start)) {
      throw new Error(`${at} needs end > start, got start=${seg.start} end=${seg.end}`);
    }
    const hasText = typeof seg.text === 'string' && seg.text.trim().length > 0;
    const hasWords = Array.isArray(seg.words) && seg.words.length > 0;
    if (!hasText && !hasWords) throw new Error(`${at} needs "text" (or a non-empty "words" array)`);
  });
  return segments;
}
