/**
 * timeline.js — a tiny seekable timeline helper (original, MIT).
 *
 * Why not real GSAP? GSAP's licence is not MIT, so framekatha cannot
 * vendor it into this repo. This helper implements the small subset of
 * the GSAP timeline API most reel scenes use — timeline().to()/fromTo()
 * with durations, positions and easings — as a PURE function of time:
 * tl.seek(t) sets every target to its state at t, forwards or backwards,
 * which is exactly what framekatha's __seek(t) contract needs.
 *
 * Using real GSAP instead: load it however you like (npm i gsap, or a
 * CDN <script> — note renders then need network), build your timeline
 * paused, and wire it up the same way:
 *
 *   const tl = gsap.timeline({ paused: true });
 *   tl.to(hero, { y: -200, duration: 1, ease: 'power3.out' });
 *   window.__seek = (t) => { tl.seek(t); draw(); };
 *   window.__ready = true;
 *
 * The scene code below only uses the subset both engines share, so
 * swapping this file for real GSAP is a two-line change.
 */

const EASES = {
  none: (x) => x,
  'power1.out': (x) => 1 - (1 - x) ** 2,
  'power2.out': (x) => 1 - (1 - x) ** 3,
  'power3.out': (x) => 1 - (1 - x) ** 4,
  'power2.inOut': (x) => (x < 0.5 ? 4 * x ** 3 : 1 - ((-2 * x + 2) ** 3) / 2),
  'back.out': (x) => 1 + 2.6 * (x - 1) ** 3 + 1.6 * (x - 1) ** 2,
  'elastic.out': (x) => (x === 0 || x === 1 ? x
    : (2 ** (-10 * x)) * Math.sin((x * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1),
};

const clamp01 = (x) => Math.min(1, Math.max(0, x));

export function timeline() {
  const tweens = []; // {target, from:{}, to:{}, start, duration, ease}
  let end = 0;

  function add(target, fromVars, toVars, position) {
    const { duration = 0.5, ease = 'power2.out', ...to } = toVars;
    const start = position === undefined ? end : position;
    const from = {};
    for (const key of Object.keys(to)) {
      if (fromVars?.[key] !== undefined) { from[key] = fromVars[key]; continue; }
      // Like GSAP, a to() tween starts from whatever earlier tweens on
      // the same prop produce at its start time (else the current value).
      let value = target[key] ?? 0;
      for (const prev of tweens) {
        if (prev.target === target && key in prev.to && prev.start <= start) {
          const k = prev.ease(clamp01((start - prev.start) / prev.duration));
          value = prev.from[key] + (prev.to[key] - prev.from[key]) * k;
        }
      }
      from[key] = value;
    }
    tweens.push({ target, from, to, start, duration, ease: EASES[ease] ?? EASES['power2.out'] });
    end = Math.max(end, start + duration);
    return api;
  }

  const api = {
    /** Animate target props TO vars (from = value captured at build time). */
    to: (target, vars, position) => add(target, null, vars, position),
    /** Animate target props FROM fromVars TO toVars. */
    fromTo: (target, fromVars, toVars, position) => add(target, fromVars, toVars, position),
    /** Total timeline duration in seconds. */
    duration: () => end,
    /**
     * Set every target to its state at time t. Pure: seeking backwards
     * restores earlier values exactly (later tweens on the same prop win
     * only once they have started).
     */
    seek(t) {
      for (const tw of tweens) {
        const local = clamp01((t - tw.start) / tw.duration);
        if (t < tw.start && tweens.some((o) => o !== tw && o.target === tw.target
          && Object.keys(tw.to).some((k) => k in o.to) && o.start <= t)) continue;
        const k = tw.ease(local);
        for (const key of Object.keys(tw.to)) {
          tw.target[key] = tw.from[key] + (tw.to[key] - tw.from[key]) * k;
        }
      }
      return api;
    },
  };
  return api;
}
