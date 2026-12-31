import test from 'node:test';
import assert from 'node:assert/strict';
import { timeline } from '../examples/gsap/timeline.js';

test('timeline helper: seek is pure forwards and backwards', () => {
  const box = { y: 100, alpha: 0 };
  const tl = timeline()
    .to(box, { y: 0, alpha: 1, duration: 1, ease: 'none' }, 0)
    .to(box, { y: -50, duration: 1, ease: 'none' }, 2);
  assert.equal(tl.duration(), 3);
  tl.seek(0.5);
  assert.equal(box.y, 50);
  assert.equal(box.alpha, 0.5);
  tl.seek(2.5);
  assert.equal(box.y, -25);
  tl.seek(0.5); // backwards restores exactly
  assert.equal(box.y, 50);
  tl.seek(0);
  assert.equal(box.y, 100);
  assert.equal(box.alpha, 0);
});

test('timeline helper: fromTo + default sequencing', () => {
  const a = { x: 0 };
  const tl = timeline()
    .fromTo(a, { x: 10 }, { x: 20, duration: 2, ease: 'none' })
    .to(a, { x: 40, duration: 1, ease: 'none' }); // starts at t=2
  tl.seek(1);
  assert.equal(a.x, 15);
  tl.seek(2.5);
  assert.equal(a.x, 30);
});
