/**
 * `framekatha doctor` — check everything a render needs and say exactly
 * how to fix what is missing. Most first-run failures are a missing
 * ffmpeg, an old Node, or a Chromium that never downloaded; doctor
 * turns each into a one-line fix instead of a stack trace mid-render.
 */
import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { ffmpegInstallHint } from './errors.js';

export const MIN_NODE_MAJOR = 18;

/** Pure: evaluate a Node version string like "v20.11.0". */
export function checkNodeVersion(version = process.version) {
  const major = Number(/^v?(\d+)/.exec(String(version))?.[1] ?? NaN);
  const pass = Number.isFinite(major) && major >= MIN_NODE_MAJOR;
  return {
    name: 'Node.js',
    status: pass ? 'pass' : 'fail',
    detail: `${version} (need >= ${MIN_NODE_MAJOR})`,
    ...(pass ? {} : {
      fix: `Install Node ${MIN_NODE_MAJOR}+ from https://nodejs.org (LTS), then re-run: framekatha doctor`,
    }),
  };
}

/** Pure: pull "ffmpeg version X" / "ffprobe version X" out of -version output. */
export function parseToolVersion(output) {
  const match = /(?:ffmpeg|ffprobe) version (\S+)/.exec(String(output ?? ''));
  return match ? match[1] : null;
}

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 15000 }, (err, stdout, stderr) => {
      resolve({ err, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
    });
  });
}

async function checkBinary(binary, platform) {
  const { err, stdout, stderr } = await run(binary, ['-version']);
  const version = parseToolVersion(stdout || stderr);
  if (err || !version) {
    return {
      name: binary, status: 'fail',
      detail: 'not found on PATH',
      fix: ffmpegInstallHint(platform),
    };
  }
  return { name: binary, status: 'pass', detail: `version ${version}` };
}

async function checkChromium(env) {
  const fromEnv = env.PUPPETEER_EXECUTABLE_PATH;
  if (fromEnv) {
    const ok = await access(fromEnv).then(() => true, () => false);
    return ok
      ? { name: 'Chromium', status: 'pass', detail: `PUPPETEER_EXECUTABLE_PATH=${fromEnv}` }
      : {
        name: 'Chromium', status: 'fail',
        detail: `PUPPETEER_EXECUTABLE_PATH points at a missing file: ${fromEnv}`,
        fix: 'Fix or unset PUPPETEER_EXECUTABLE_PATH, or run: npx puppeteer browsers install chrome',
      };
  }
  try {
    const { default: puppeteer } = await import('puppeteer');
    const exe = puppeteer.executablePath();
    const ok = await access(exe).then(() => true, () => false);
    return ok
      ? { name: 'Chromium', status: 'pass', detail: `bundled via puppeteer (${exe})` }
      : {
        name: 'Chromium', status: 'fail',
        detail: `puppeteer expects Chromium at ${exe} but it is not there`,
        fix: 'Download it: npx puppeteer browsers install chrome  '
          + '(or set PUPPETEER_EXECUTABLE_PATH to an existing Chrome/Chromium)',
      };
  } catch (err) {
    return {
      name: 'Chromium', status: 'fail',
      detail: `puppeteer is not loadable: ${err.message}`,
      fix: 'Reinstall dependencies: npm install framekatha  (puppeteer downloads Chromium on install)',
    };
  }
}

async function checkFonts(platform) {
  // fc-list is the reliable probe on Linux; elsewhere font checks are
  // best-effort warnings (captions fall back to a default font).
  const { err, stdout } = await run('fc-list', [':', 'family']);
  if (err) {
    return {
      name: 'Caption fonts', status: 'warn',
      detail: 'could not list fonts (fc-list unavailable) — captions will use a fallback font',
      fix: platform === 'win32'
        ? 'For Hinglish captions install "Noto Sans Devanagari" from fonts.google.com.'
        : 'For Hinglish captions install Noto fonts (Debian/Ubuntu: sudo apt install fonts-noto-core).',
    };
  }
  const families = stdout.toLowerCase();
  const hasLatin = /dejavu sans|noto sans|liberation sans|arial/.test(families);
  const hasDevanagari = families.includes('devanagari');
  if (hasLatin && hasDevanagari) {
    return { name: 'Caption fonts', status: 'pass', detail: 'Latin + Devanagari fonts found' };
  }
  return {
    name: 'Caption fonts',
    status: hasLatin ? 'warn' : 'fail',
    detail: hasLatin
      ? 'Latin font found, but no Devanagari font — Hinglish captions may render as tofu boxes'
      : 'no common caption font found (DejaVu/Noto/Liberation)',
    fix: 'Install fonts: sudo apt install fonts-noto-core fonts-dejavu-core  '
      + '(or pass --font "<installed font name>")',
  };
}

/**
 * Run all checks. Returns {pass, checks:[{name,status,detail,fix?}]}.
 * `pass` is false only on a hard failure (warnings still render).
 */
export async function runDoctor({ env = process.env, platform = process.platform } = {}) {
  const checks = [
    checkNodeVersion(),
    await checkBinary('ffmpeg', platform),
    await checkBinary('ffprobe', platform),
    await checkChromium(env),
    await checkFonts(platform),
  ];
  return { pass: checks.every((c) => c.status !== 'fail'), checks };
}

/** Human-readable doctor report. */
export function formatDoctorReport(report) {
  const icon = { pass: 'PASS', warn: 'WARN', fail: 'FAIL' };
  const lines = report.checks.map((c) => `${icon[c.status]}  ${c.name}: ${c.detail}`
    + (c.fix ? `\n      fix: ${c.fix}` : ''));
  lines.push(report.pass
    ? 'doctor: ready to render (try: framekatha init my-reel)'
    : 'doctor: fix the FAIL items above, then re-run framekatha doctor');
  return lines.join('\n');
}
