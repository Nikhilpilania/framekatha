# Timeline (GSAP-style) example

A seekable-timeline scene: tweens are declared once, then
`window.__seek(t)` calls `tl.seek(t)` and draws — the pattern for any
GSAP-driven reel.

```bash
npx framekatha examples/gsap/scene.html -o gsap-reel.mp4 --duration 6 \
  --captions examples/gsap/captions.json
```

**Honest note on GSAP itself:** GSAP's licence is not MIT, so this repo
cannot vendor it. `timeline.js` is a tiny original helper implementing
the subset most scenes use (`timeline().to()/fromTo()`, positions,
easings, pure `seek(t)`), so the example renders offline. To use real
GSAP, install/load it yourself and keep the same wiring — a paused
timeline plus `tl.seek(t)` inside `__seek` (snippet in `timeline.js`).
