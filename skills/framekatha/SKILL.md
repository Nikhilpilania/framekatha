---
name: framekatha
description: Produce vertical reels (Reels/Shorts/TikTok) end-to-end with framekatha — script, segment timings, a deterministic __seek(t) scene (Three.js/WebGL/canvas), word-highlighted Hinglish/English captions, render, and QC. Use when asked to make/render a reel, short, explainer video, kinetic typography video, or to turn a web scene into MP4 without jitter.
---

# framekatha — agent-native reel production

framekatha renders a web scene to vertical MP4 **frame by frame**: the scene
exposes `window.__seek(t)` and draws itself at exactly time `t`; headless
Chromium screenshots frame `N` at `t = N/fps`; ffmpeg encodes with captions,
voice and music. Prefer the **MCP tools** when available (`render_scene`,
`make_captions`, `mux_audio`, `qc_video`, `list_templates`); otherwise use
the CLI (`npx framekatha …`) or library API.

## Why seek, never record

Realtime capture (MediaRecorder, screen recording) ties frame timing to
machine load: heavy scenes jitter, drop frames, and drift out of sync with
voiceover and captions — and every take differs. With `__seek(t)` a slow
frame only makes the render take longer; it can never make the video worse.
Same input → same frames, on any machine, no GPU required. **Never** fall
back to realtime capture to "save time"; shrink resolution/fps for drafts
instead.

## Workflow

### 1. Script first, timed to seconds

Write the script as beats with a hook in the first 1.5s. Budget ~2.2 words
per second for Hinglish/English voiceover. Decide total duration up front
(30–45s is the sweet spot for explainers; 6–15s for kinetic type).

### 2. Segment timings

Produce caption segments as JSON — one object per spoken phrase:

```json
[
  { "start": 0.1, "end": 2.0, "text": "Popcorn एक pressure bomb है" },
  { "start": 2.1, "end": 4.2, "text": "दाने के अंदर steam बनती है" }
]
```

From TTS/Whisper, keep per-word timings when you have them
(`words: [{word, start, end}]`); otherwise framekatha distributes word
timings weighted by display width (grapheme-aware, so Devanagari words
time correctly). Keep segments ≤ ~7 words; captions chunk into phrases
of ≤3 words with the active word highlighted.

**Hinglish rules:** write Hindi words in Devanagari when the audience
reads it (mixed script captions outperform pure Roman for retention in
Indian short-form), keep technical terms in Latin (`pressure`, `steam`,
`180 degree`), and never transliterate numbers. framekatha auto-selects a
Devanagari font; the render machine needs one installed
(e.g. `fonts-noto-core` / Noto Sans Devanagari) or captions render as
tofu boxes — check with `fc-list | grep -i devanagari` before rendering.

### 3. Scene: a pure function of t

Start from a template (`list_templates`: explainer / kinetic / stats / before-after; run `doctor` first on a new machine) and
edit words/numbers, or write a scene honouring the contract:

```js
window.__seek = (t) => { /* draw frame for exactly t seconds, synchronously */ };
window.__seek(0);
window.__ready = true;   // after assets load
```

Hard rules (violating any one breaks determinism):

- No `requestAnimationFrame`, no `Date.now()` / `performance.now()` in the
  draw path, no unseeded `Math.random()` — seed by index instead.
- Draw synchronously inside `__seek`; the screenshot right after must show
  exactly time `t`.
- Everything (positions, counters, colours, camera) is computed from `t`
  with easing helpers. State that accumulates across frames is forbidden;
  if you need "state", derive it from `t`.
- Design at 1080×1920 logical units and scale by `innerWidth/1080` so the
  same scene renders at draft (540×960) and final sizes.
- Keep text out of the bottom ~400px (platform UI) and top ~180px.

See `references/scene-contract.md` for patterns (phases, counters, seeded
particles, Three.js scenes) and `references/caption-format.md` for the
segment schema.

### 4. Render

MCP: `render_scene { scene, output, duration, captions, voice, music, workers }`.
CLI equivalent:

```bash
npx framekatha scene.html -o reel.mp4 --duration 40 \
  --width 1080 --height 1920 --fps 30 --scale 1.5 --workers 4 \
  --captions segments.json --audio voice.wav --music bed.wav --music-volume 0.35
```

Draft at 540×960 / fps 15 to check timing, final at 1080×1920 / fps 30.
`--workers N` renders frame ranges on parallel pages; output is identical.
Keep N ≤ spare CPU cores — on shared/single-core machines parallel pages
contend and can be slower than `--workers 1`.
Voice first, music low (0.3–0.4); loudnorm to −14 LUFS is on by default.

### 5. QC before you call it done

Always run `qc_video` (or `framekatha qc reel.mp4 --duration 40`) and report
the checks: vertical aspect, resolution, fps, duration, codec, loudness.
Also extract 2–3 poster frames (`ffmpeg -ss <t> -i reel.mp4 -frames:v 1
poster.png`) and actually look at them: captions readable, no tofu boxes,
no text under platform UI, hook visible in frame 1. A render you haven't
looked at is not done.

### 6. Iterate cheaply

- Caption text/timing fix → `make_captions` + re-render (or burn via
  `mux_audio` only if picture is unchanged and captions weren't burned).
- Voice/music change → `mux_audio`, no re-render.
- Scene tweak → re-render only; timings/captions are already locked.

## Failure modes

- **"scene never set window.__ready"** — assets still loading or a JS
  error; check scene console output in the render log.
- **Tofu boxes in captions** — no Devanagari font on the render machine
  (see step 2).
- **Jitter in output** — the scene used rAF/wall-clock/random; find and
  remove it, don't re-render hoping.
- **Captions drift from voice** — segment timings don't match the actual
  voice file; re-time from the audio, never stretch segments by eye.
- **Slow render** — draft smaller, add `--workers`, or shard with
  `frameRange` across machines; never switch to realtime capture.
