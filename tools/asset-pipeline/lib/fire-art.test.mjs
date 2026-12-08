import assert from 'node:assert/strict';
import { test } from 'node:test';
import { campfireArt } from './fire-art.mjs';

test('campfire flames loop through eight different silhouettes with a fixed base', () => {
  const { cold, flames, smoke } = campfireArt();
  assert.deepEqual([cold.w, cold.h], [32, 18]);
  assert.equal(flames.length, 8);
  assert.equal(smoke.length, 4);
  assert.equal(new Set(smoke.map(({ data }) => data.toString('base64'))).size, 4);
  assert.equal(new Set(flames.map(({ data }) => data.toString('base64'))).size, 8);
  const base = Array.from({ length: 24 }, (_, x) => flames[0].get(x, 26)[3]);
  assert.equal(base.filter(Boolean).length, 19);
  for (const [index, flame] of flames.entries()) {
    assert.deepEqual([flame.w, flame.h], [24, 28]);
    assert.deepEqual(Array.from({ length: flame.w }, (_, x) => flame.get(x, 26)[3]), base);
    const next = flames[(index + 1) % flames.length];
    let changed = 0;
    for (let y = 0; y < flame.h; y++) {
      for (let x = 0; x < flame.w; x++) changed += Number(flame.get(x, y)[3] !== next.get(x, y)[3]);
    }
    assert.ok(changed > 10 && changed < 160, `silhouette change at frame ${index}: ${changed} pixels`);
  }
});
