import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SHIMMER_STRIPS, shimmerCalm, shimmerFrame, shimmerKind, shimmerOffset, tileHash } from './water-shimmer.mjs';

test('hashes integer tiles deterministically to unsigned 32-bit values', () => {
  const tiles = [[0, 0], [-11, 23], [40000, -70000], [3, 4]];
  const hashes = tiles.map(([x, y]) => tileHash(x, y));
  assert.deepEqual(tiles.map(([x, y]) => tileHash(x, y)), hashes);
  for (const hash of hashes) assert.ok(Number.isInteger(hash) && hash >= 0 && hash < 2 ** 32);
  assert.equal(new Set(hashes).size, tiles.length);
});

test('selects sparse kinds and offsets each strip inside its tile', () => {
  const counts = { glint: 0, wave: 0 };
  for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) {
    const kind = shimmerKind(x, y);
    if (kind !== null) counts[kind]++;
    for (const [kind, { width, height }] of Object.entries(SHIMMER_STRIPS)) {
      const offset = shimmerOffset(x, y, kind);
      assert.ok(offset.x >= 6 && offset.x + width <= 26);
      assert.ok(offset.y >= 6 && offset.y + height <= 26);
    }
  }
  for (const [kind, rate] of [['glint', 1 / 3], ['wave', 1 / 8]]) {
    assert.ok(Math.abs(counts[kind] / 10000 - rate) <= rate / 5, `${kind}: ${counts[kind]}`);
  }
});

test('plays every frame for its full duration, with a stable rest between plays', () => {
  for (const [kind, { frames, frameMs }] of Object.entries(SHIMMER_STRIPS)) {
    const startTimes = [];
    for (const [x, y] of [[3, 4], [4, 4], [3, 5], [-6, 11]]) {
      const sample = (time, calm = 1) => shimmerFrame(time, x, y, kind, calm);
      const runs = [];
      let start = 0;
      let frame = sample(0);
      for (let time = 1; time < 60000; time++) {
        const next = sample(time);
        assert.equal(sample(time, 0), -1);
        assert.equal(sample(time), next);
        if (next === frame) continue;
        runs.push({ start, frame, duration: time - start });
        start = time;
        frame = next;
      }
      const firstPlay = runs.findIndex((run) => run.frame === 0 && run.start > 0);
      const complete = runs.slice(firstPlay);
      assert.ok(complete.length >= 4 * (frames + 1));
      startTimes.push(complete[0].start);
      const rest = complete[frames].duration;
      assert.ok(rest >= 1500 && rest <= 4500);
      for (const [index, run] of complete.entries()) {
        const expected = index % (frames + 1);
        assert.equal(run.frame, expected === frames ? -1 : expected);
        assert.equal(run.duration, expected === frames ? rest : frameMs);
      }
    }
    assert.equal(new Set(startTimes).size, startTimes.length);
  }
});

test('maps weather to calm and thins tiles without shifting their frame', () => {
  for (const [weather, calm] of [['clear', 1], ['cloudy', 0.6], ['rain', 0.3], ['storm', 0.15], ['fog', 0.3], ['unknown', 1]]) {
    assert.equal(shimmerCalm(weather), calm);
  }
  let shown = 0;
  let hidden = 0;
  for (let x = 0; x < 100; x++) {
    for (let time = 0; time < 10000; time += 200) {
      const clear = shimmerFrame(time, x, 4, 'glint', 1);
      const rain = shimmerFrame(time, x, 4, 'glint', 0.3);
      if (rain >= 0) assert.equal(rain, clear);
      if (clear >= 0) rain >= 0 ? shown++ : hidden++;
    }
  }
  assert.ok(shown > 0 && hidden > 0);
});
