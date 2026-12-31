# Changelog

## 0.3.0 — doctor, init, presets, more templates

- **`framekatha doctor`** (CLI + MCP `doctor` tool): checks Node,
  ffmpeg/ffprobe, Chromium and caption fonts, with a concrete fix per
  failure and a non-zero exit code on hard failures.
- **`framekatha init [dir]`**: scaffolds a starter reel (`scene.html`,
  `captions.json`, README) that renders out of the box; refuses to
  overwrite without `--force`.
- **Caption safe-area presets**: `--caption-preset reels|tiktok|shorts|none`
  (MCP: `captionPreset`) sets ASS margins that keep captions clear of
  each platform's UI. Closes #2.
- **Before/after split-screen template** (`before-after`). Closes #5.
- **GSAP-style timeline example** (`examples/gsap/`): tiny original
  seekable timeline helper (GSAP is not MIT, so it cannot be vendored)
  with a two-line swap to real GSAP. Closes #1.
- **Windows path tests** for ffmpeg filter escaping (drive letters, UNC,
  apostrophes, brackets). Closes #4.
- **Actionable errors**: missing files say where they looked, missing
  ffmpeg prints install instructions, bad captions JSON reports
  line/column context.

## 0.2.1

- `--dry-run` flag: validate inputs and print the exact ffmpeg command without rendering (contributed by @Fr0styBox, PR #6 — first external contribution).
- Official MCP Registry metadata (`server.json`, `mcpName`).
- README: corrected MCP install command; CI installs ffmpeg for the QC test.

## 0.2.0 — agent-native reel studio

- **Renamed before first release**: this project was developed under the
  working name "seekreel" and renamed to **framekatha** (frame + katha,
  कथा, "story") before publishing, to avoid a name collision with the
  existing github.com/highnet/seekreel project. No version was ever
  published under the old name.

- **MCP server** (`framekatha-mcp`, also `framekatha mcp`): `render_scene`,
  `make_captions`, `mux_audio`, `qc_video`, `list_templates` over stdio,
  built on the official `@modelcontextprotocol/sdk`. Covered by an
  automated JSON-RPC handshake + tools test.
- **Agent skill** (`skills/framekatha/`): end-to-end reel workflow for AI
  agents, with scene-contract and caption-format references.
- **Templates**: explainer (Hinglish captions), kinetic typography, and
  stats — original, procedural, zero external assets, each with
  `captions.json`. `framekatha templates` lists them; MCP `render_scene`
  accepts a template id.
- **Hinglish captions**: grapheme-aware word timing and phrase width for
  Devanagari + Latin mixed text; Devanagari font auto-selected
  (`--font` to override).
- **QC**: `framekatha qc` / `qcVideo()` checks vertical aspect, resolution,
  fps, duration, codec, pixel format, audio and LUFS loudness.
- **Audio mux**: `muxAudio()` swaps voice/music without re-encoding picture.
- **Parallel rendering**: `--workers N` / `workers` renders frame ranges
  on parallel pages with identical output frames; `frameRange` shards
  renders across machines; `partitionRanges()` exported.
- **Robustness**: screenshot retry with re-seek (safe because scenes are
  pure functions of t) and a generous Puppeteer protocol timeout for
  busy/shared CPUs.

## 0.1.0

- Deterministic frame-by-frame rendering of Three.js/WebGL/canvas scenes
  to vertical MP4 via the `window.__seek(t)` contract.
- Word-highlighted ASS/SRT captions from segment timings.
- Voice + music muxing with −14 LUFS loudnorm, supersampling.
