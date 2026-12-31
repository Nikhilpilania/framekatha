/**
 * `framekatha init [dir]` — scaffold a starter reel project that
 * renders out of the box: a canvas scene honouring the __seek(t)
 * contract, caption segments, and a README with the exact commands.
 * Zero external assets, works offline.
 */
import { mkdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';

export const SCAFFOLD_SCENE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>my first framekatha reel</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#0b0b12}canvas{display:block}</style>
</head>
<body>
<canvas id="c"></canvas>
<script>
// Starter scene. The contract framekatha needs:
//   window.__seek(t) draws the frame for exactly t seconds (synchronously)
//   window.__ready = true once everything is loaded
// Keep __seek a pure function of t (no Date.now / requestAnimationFrame)
// and the render is deterministic: same input, same frames, every run.
const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
let W = 0, H = 0, U = 1;
function resize() { W = canvas.width = innerWidth; H = canvas.height = innerHeight; U = W / 1080; }
addEventListener('resize', resize); resize();

const LINES = [
  [0.0, 2.0, 'HELLO,', '#ffd23f'],
  [2.0, 4.0, 'THIS IS', '#2ee6a8'],
  [4.0, 6.0, 'FRAMEKATHA', '#4fd8ff'],
];
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const easeOut = (x) => 1 - Math.pow(1 - clamp01(x), 3);

window.__seek = (t) => {
  const [start, , word, accent] = LINES.find(([s, e]) => t >= s && t < e) ?? LINES[LINES.length - 1];
  const local = t - start;
  ctx.fillStyle = '#0b0b12'; ctx.fillRect(0, 0, W, H);
  // Rising bars behind the word.
  for (let i = 0; i < 12; i += 1) {
    const h = (0.25 + 0.55 * Math.abs(Math.sin(t * 1.4 + i * 0.7))) * H * 0.42;
    ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.08)' : accent + '55';
    ctx.fillRect((60 + i * 82) * U, H - h, 52 * U, h);
  }
  const pop = 0.7 + 0.3 * easeOut(local / 0.35);
  ctx.textAlign = 'center';
  ctx.font = '900 ' + Math.round(150 * U * pop) + 'px system-ui, sans-serif';
  ctx.fillStyle = accent;
  ctx.fillText(word, W / 2, H * 0.42);
  ctx.font = '600 ' + Math.round(44 * U) + 'px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillText('edit scene.html + captions.json, then re-render', W / 2, H * 0.5);
};
window.__seek(0);
window.__ready = true;
</script>
</body>
</html>
`;

export const SCAFFOLD_CAPTIONS = [
  { start: 0.05, end: 1.95, text: 'Hello, this is' },
  { start: 2.05, end: 3.95, text: 'your first reel' },
  { start: 4.05, end: 5.95, text: 'rendered frame by frame' },
];

export function scaffoldReadme(dirName) {
  return `# ${dirName} — framekatha starter reel

Render it:

\`\`\`bash
npx framekatha scene.html -o reel.mp4 --duration 6 --captions captions.json
npx framekatha qc reel.mp4 --duration 6
\`\`\`

First time? Check your setup: \`npx framekatha doctor\`

## Make it yours

- \`scene.html\` — the visuals. \`window.__seek(t)\` must draw the frame for
  exactly \`t\` seconds, synchronously. Pure function of t = deterministic
  render (no jitter, no dropped frames, captions never drift).
- \`captions.json\` — \`[{"start":0,"end":2,"text":"..."}]\` in seconds.
  Hinglish works: Devanagari + Latin mixed, word-highlighted automatically.
  Add \`--caption-preset reels|tiktok|shorts\` to keep captions clear of
  each platform's UI.
- Add voice/music: \`--audio voice.wav --music bed.wav --music-volume 0.35\`
  (loudness is normalised to -14 LUFS automatically).
- More starters: \`npx framekatha templates\`
`;
}

/**
 * Create the scaffold. Refuses to overwrite existing files unless
 * {force:true}. Returns {dir, files:[names]}.
 */
export async function initProject(dir = 'my-reel', { force = false } = {}) {
  const target = path.resolve(dir);
  const files = {
    'scene.html': SCAFFOLD_SCENE,
    'captions.json': `${JSON.stringify(SCAFFOLD_CAPTIONS, null, 2)}\n`,
    'README.md': scaffoldReadme(path.basename(target)),
  };
  if (!force) {
    for (const name of Object.keys(files)) {
      const exists = await access(path.join(target, name)).then(() => true, () => false);
      if (exists) {
        throw new Error(
          `${path.join(target, name)} already exists — refusing to overwrite. `
          + 'Pick another folder (framekatha init other-name) or pass --force.',
        );
      }
    }
  }
  await mkdir(target, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    await writeFile(path.join(target, name), content);
  }
  return { dir: target, files: Object.keys(files) };
}
