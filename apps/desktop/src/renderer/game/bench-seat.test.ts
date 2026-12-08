import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { readManifest } from '../art/manifest.js';
import { benchSeat, seatOffset, slideSeat } from './bench-seat.js';
import { feetPixel } from './world-geometry.js';

const bench = { x: 4, y: 4, w: 2 };
const approaches = [
  [4, 5, 0, -30], [5, 5, -32, -30],
  [4, 3, 0, 34], [5, 3, -32, 34],
  [3, 4, 32, 2], [6, 4, -64, 2],
] as const;

it.each(approaches)('seats from approach (%i, %i) on both tile centers', (x, y, dx, dy) => {
  const stand = feetPixel(x, y);
  expect(benchSeat(bench, stand, 0).offset).toEqual({ x: dx, y: dy });
  expect(benchSeat(bench, stand, 1).offset).toEqual({ x: dx + 32, y: dy });
});

it('draws both seats just in front of the bench and behind the next row', () => {
  const manifest = readManifest(JSON.parse(readFileSync(new URL('../../../../../assets/manifest.json', import.meta.url), 'utf8')));
  const art = manifest.props?.bench;
  const benchDepth = 5 * 32 - art!.anchor![1] + art!.sortY!;
  for (const index of [0, 1]) {
    const { depth } = benchSeat(bench, feetPixel(4, 5), index);
    expect(depth).toBeGreaterThan(benchDepth);
    expect(depth).toBeLessThan(5 * 32);
  }
});

it('eases on and off in 200 ms and reverses without a jump', () => {
  const seat = benchSeat(bench, feetPixel(4, 5), 0);
  const entering = slideSeat(undefined, seat, 0)!;
  expect(seatOffset(entering, 50).y).toBeCloseTo(-4.6875);
  expect(seatOffset(entering, 200)).toEqual(seat.offset);
  const interrupted = slideSeat(entering, undefined, 100)!;
  expect(seatOffset(interrupted, 100)).toEqual({ x: 0, y: -15 });
  expect(seatOffset(interrupted, 300)).toEqual({ x: 0, y: 0 });
});
