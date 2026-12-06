import assert from 'node:assert/strict';
import { test } from 'node:test';
import { animationFrame, animationRect } from './building-animations.mjs';

const cloth = { frames: 4, frameSize: [17, 15], frameMs: 180 };
const smoke = { frames: 6, frameSize: [16, 32], frameMs: 220 };

test('building frames advance on time boundaries and loop', () => {
  for (const animation of [cloth, smoke]) {
    const { frames, frameMs } = animation;
    for (let i = 0; i < frames * 2; i++) {
      assert.equal(animationFrame(animation, i * frameMs), i % frames);
      assert.equal(animationFrame(animation, (i + 1) * frameMs - 1), i % frames);
    }
    assert.equal(animationFrame(animation, -1), frames - 1);
  }
});

test('building strip source rectangles use the frame width as the stride', () => {
  assert.deepEqual(animationRect(cloth, 0), { sx: 0, sy: 0, w: 17, h: 15 });
  assert.deepEqual(animationRect(cloth, 3), { sx: 51, sy: 0, w: 17, h: 15 });
  assert.deepEqual(animationRect(smoke, 5), { sx: 80, sy: 0, w: 16, h: 32 });
});
