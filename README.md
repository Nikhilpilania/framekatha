# framekatha

[![Nikhilpilania/framekatha MCP server](https://glama.ai/mcp/servers/Nikhilpilania/framekatha/badges/score.svg)](https://glama.ai/mcp/servers/Nikhilpilania/framekatha)

**The agent-native reel studio: an MCP server + agent skill + deterministic render engine that turns web scenes into vertical MP4 — seek to each frame instead of recording in realtime.**

*frame + katha (कथा, "story"): every frame of the story, exactly where you put it.*

![Demo poster frame](docs/poster.png)

`examples/demo.mp4` and the template previews in this repo were rendered with framekatha itself.

AI agents can now write scripts, scenes and captions — but the last mile, turning a web scene into a postable vertical video, is where pipelines break: realtime capture jitters, captions drift off the voiceover, loudness is wrong, and nobody checks the output. framekatha is that last mile, built for agents first and humans equally:

- **MCP server** (`framekatha-mcp`) — `render_scene`, `make_captions`, `mux_audio`, `qc_video`, `list_templates`, `doctor`. Claude Code / Claude Desktop / any MCP client can go script → scene → render → QC without touching ffmpeg.
- **Agent skill** (`skills/framekatha/SKILL.md`) — teaches an agent the full workflow: script beats, segment timings, the `__seek(t)` scene contract, Hinglish caption rules, draft/final renders, and mandatory QC.
- **Deterministic engine** — frame `N` is always `__seek(N/fps)` screenshotted in headless Chromium (software WebGL, no GPU needed) and encoded by ffmpeg. Same input → same frames, every run, on any machine.
- **Templates** — explainer, kinetic typography, stats, and before/after split-screen reels: original, procedural, zero external assets. Copy, edit words/numbers, render.
- **Hinglish captions** — Devanagari + Latin mixed script with grapheme-aware timing/width and automatic Devanagari font selection. Built for how Indian short-form actually talks.
- **Parallel rendering** — `--workers N` renders frame ranges on parallel pages; the frames are identical (hash-verified). Use N ≤ your spare cores: on a single-core or heavily shared machine, parallel pages contend and can be slower than `--workers 1`. Shard across machines with `frameRange`.

## The problem

The usual way to turn a WebGL/canvas scene into video is realtime capture: `MediaRecorder`, OBS, a screen recording. That ties your video to your machine's frame rate. On a busy CPU you get jitter, dropped frames, uneven motion, and audio that drifts out of sync — worst exactly where scenes get heavy — and every take is different, so you can't diff, cache, or reproduce a render.

This bites hardest for short-form vertical video (Reels / Shorts / TikTok), where the whole format is precise cuts, word-timed captions, and voiceover sync. And it bites agents hardest of all: an agent can't "watch the capture and redo it if it stuttered" — it needs a render that is correct by construction, plus a QC tool to verify the result.

## Architecture

```mermaid
flowchart LR
  A[Agent / human] -->|MCP tools or CLI| B[framekatha]
  B --> C[list_templates]
  B --> D[make_captions segments to ASS/SRT]
  B --> E[render_scene]
  E --> F[Headless Chromium: seek N/fps per frame]
  F --> G[ffmpeg encode: captions + voice/music + loudnorm]
  G --> H[qc_video: specs + LUFS pass/fail]
  B --> I[mux_audio: audio swap, no re-render]
```

```
script ──► segment timings ──► scene (__seek contract) ──► render ──► QC ──► post
              │                                               ▲
              └──────────── captions (ASS, highlighted) ──────┘
```

## Install

Requirements: Node ≥ 18 and `ffmpeg` on your PATH. For Devanagari captions, a Devanagari font (e.g. Noto Sans Devanagari; Debian/Ubuntu: `sudo apt install fonts-noto-core`).

```bash
npm install framekatha        # library + CLI + MCP server
npx framekatha --help
```

### Use from Claude Code / Claude Desktop (MCP)

```json
{
  "mcpServers": {
    "framekatha": {
      "command": "npx",
      "args": ["-y", "-p", "framekatha", "framekatha-mcp"]
    }
  }
}
```

Claude Code: `claude mcp add framekatha -- npx -y -p framekatha framekatha-mcp`. Then ask your agent to *"make a 30s explainer reel about why popcorn pops, Hinglish captions, and QC it before showing me"* — it has the tools (`render_scene`, `make_captions`, `mux_audio`, `qc_video`, `list_templates`, `doctor`) and, with `skills/framekatha/` installed, the workflow.

## Quickstart (humans)

Check your setup, scaffold a starter project, render it:

```bash
npx framekatha doctor        # Node / ffmpeg / Chromium / fonts, with fixes
npx framekatha init my-reel  # scene.html + captions.json that render as-is
cd my-reel
npx framekatha scene.html -o reel.mp4 --duration 6 --captions captions.json
npx framekatha qc reel.mp4 --duration 6
```

Render a bundled template:

```bash
git clone https://github.com/nikhilpilania/framekatha.git
cd framekatha && npm install
npx framekatha templates
npx framekatha examples/templates/kinetic/scene.html -o reel.mp4 --duration 6 \
  --width 1080 --height 1920 --fps 30 --workers 4 \
  --captions examples/templates/kinetic/captions.json
npx framekatha qc reel.mp4 --duration 6
```

Render your own scene with voice + music:

```bash
npx framekatha scene.html -o reel.mp4 --duration 40 \
  --width 1080 --height 1920 --fps 30 --scale 1.5 --workers 4 \
  --captions segments.json \
  --audio voice.wav --music bed.wav --music-volume 0.35
```

## Templates

| Template | What it is | Preview |
|---|---|---|
| `explainer` | Hook + animated pressure-gauge diagram + fact counter; Hinglish captions | ![explainer](docs/template-explainer.png) |
| `kinetic` | Word-by-word punchy type on colour blocks, timed to captions | ![kinetic](docs/template-kinetic.png) |
| `stats` | Count-up hero number + animated bars (sample data — replace it) | ![stats](docs/template-stats.png) |
| `before-after` | Animated divider wipes dull before → vivid after | — |

Each template is a self-contained HTML scene + `captions.json` under `examples/templates/`. No models, no textures, no external assets.

## Writing a scene

Any page works — Three.js, plain canvas 2D, SVG, DOM — as long as it honours the contract:

1. `window.__ready = true` once everything is loaded (`window.__render` is accepted as an alias for `__seek`).
2. `window.__seek(t)` draws the frame for time `t` **synchronously** — no `requestAnimationFrame`, no `Date.now()`, no unseeded `Math.random()`. If it's a pure function of `t`, the render is deterministic.

```html
<script type="module">
import * as THREE from 'three';
// ... build scene ...
window.__seek = (t) => {
  hero.rotation.y = t * 0.8;
  camera.position.x = Math.sin(t * 0.35) * 1.6;
  renderer.render(scene, camera);
};
window.__seek(0);
window.__ready = true;
</script>
```

See [`examples/demo.html`](examples/demo.html), the templates, and [`skills/framekatha/references/scene-contract.md`](skills/framekatha/references/scene-contract.md) for patterns (phases, counters, seeded particles, safe zones).

## Captions (incl. Hinglish)

Caption segments are plain JSON — the shape a TTS or Whisper timing pass emits:

```json
[
  { "start": 0.1, "end": 2.0, "text": "Popcorn एक pressure bomb है" },
  { "start": 2.1, "end": 4.2, "text": "दाने के अंदर steam बनती है" }
]
```

Words chunk into short phrases (≤3, no one-word orphan tails, width-aware so long Devanagari words don't overflow) and the active word is highlighted. Per-word timings are used when provided; otherwise they're distributed weighted by grapheme-aware display width, so conjuncts like क्ष time correctly. If any segment contains Devanagari, a Devanagari-capable font is selected automatically (override with `--font`).

```bash
npx framekatha captions segments.json -o captions.ass
npx framekatha captions segments.json -o captions.srt
# Keep captions clear of platform UI (safe-area margins):
npx framekatha scene.html -o reel.mp4 --duration 40 --captions segments.json --caption-preset tiktok
```

`--caption-preset reels|tiktok|shorts|none` sets caption margins for each
platform's action rail and description block.

## QC

```bash
npx framekatha qc reel.mp4 --duration 40
# PASS  vertical-aspect: 1080x1920
# PASS  fps: 30.00 fps (target 30±1)
# PASS  loudness: -14.0 LUFS (target -14±2.5)
# QC: PASS
```

Checks resolution, vertical aspect, fps, duration, codec, pixel format, audio presence and integrated loudness — the delivery specs short-form platforms expect. Agents get the same report structured via `qc_video`.

## Library API

```js
import { renderReel, qcVideo, muxAudio, listTemplates, segmentsToAss } from 'framekatha';

await renderReel({
  input: 'scene.html', output: 'reel.mp4', duration: 40,
  width: 1080, height: 1920, fps: 30, scale: 1.5, workers: 4,
  captions: segments,
  audio: [{ path: 'voice.wav', volume: 1.2 }, { path: 'bed.wav', volume: 0.35 }],
  onProgress: ({ frame, total }) => console.log(frame, '/', total),
});
const report = await qcVideo('reel.mp4', { duration: 40, requireAudio: true });
```

`frameRange: [start, end]` renders a shard of frames (absolute-indexed filenames) for cross-machine rendering; `partitionRanges(total, workers)` is exported too. The caption module is dependency-free on its own: `framekatha/captions`.

## CLI reference

```
framekatha doctor
framekatha init [dir] [--force]
framekatha <scene.html|url> -o <out.mp4> --duration <seconds> [options]
framekatha captions <segments.json> -o <out.ass|out.srt> [options]
framekatha qc <video.mp4> [--duration <sec>]
framekatha templates
framekatha mcp            # MCP server on stdio (same as framekatha-mcp)
```

Run `framekatha --help` for all flags (`--width/--height/--fps/--scale/--workers`, `--captions/--font`, `--audio/--music` + volumes, `--no-loudnorm`, `--crf/--preset`, `--frames-dir`, …).

## How it compares

- **Realtime capture (MediaRecorder / OBS):** fast, but frame timing depends on machine load; jitter and A/V drift are baked in, and an agent can't verify or reproduce a take.
- **Remotion:** excellent for React-based video, with its own framework and licensing for larger teams. framekatha is a small tool for scenes you already have as a web page (Three.js, canvas, anything), plus the MCP/agent layer.
- **ffmpeg alone:** great at encoding, but it can't run your scene. framekatha is the deterministic frame source — and the caption/QC layer — in front of it.
- **Hosted video APIs:** per-render pricing and your scenes leave your machine. framekatha is local, MIT, and runs on a laptop with no GPU.

## Roadmap

- [ ] Motion blur via sub-frame averaging (capture N sub-frames per output frame)
- [ ] Transparent-background output (WebM/ProRes with alpha)
- [x] Caption safe-area presets (`--caption-preset reels|tiktok|shorts`)
- [ ] Per-word karaoke `\k` timing mode
- [ ] Watch mode: re-render only changed frame ranges
- [x] GSAP-style timeline example (`examples/gsap/`) + before/after template
- [ ] More templates: data-viz, talking-head overlays
- [ ] MCP resources/prompts: scene-contract reference served to agents directly

## Contributing

Issues and PRs are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Good first issues are labelled in the
[issue tracker](https://github.com/nikhilpilania/framekatha/issues) —
e.g. a `--format webm` output option.

## License

MIT © Nikhil Pilania. Built from a production short-form video pipeline — the one behind my own explainer reels, where realtime capture shake made early renders unusable — extracted and generalised so anyone (or any agent) making web-scene reels can skip the jitter.
