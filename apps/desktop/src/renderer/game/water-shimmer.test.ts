import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { isOpenWater, shimmerCalm, shimmerFrame, shimmerKind, shimmerOffset, tileHash } from './water-shimmer.js';

it('matches the pipeline tile choices, offsets, timing and weather', async () => {
  const runtime = resolve(import.meta.dirname, '../../../../../tools/asset-pipeline/runtime/water-shimmer.mjs');
  const reference = await import(/* @vite-ignore */ pathToFileURL(runtime).href) as {
    tileHash: typeof tileHash;
    shimmerKind: typeof shimmerKind;
    shimmerOffset: typeof shimmerOffset;
    shimmerFrame: typeof shimmerFrame;
    shimmerCalm: typeof shimmerCalm;
  };

  for (const [x, y] of [[0, 0], [1, 0], [4, 7], [4, 8], [-12, 5], [43210, -90000]] as const) {
    expect(tileHash(x, y)).toBe(reference.tileHash(x, y));
    expect(shimmerKind(x, y)).toBe(reference.shimmerKind(x, y));
    for (const kind of ['glint', 'wave'] as const) {
      expect(shimmerOffset(x, y, kind)).toEqual(reference.shimmerOffset(x, y, kind));
      for (const time of [-6001, -1, 0, 199, 200, 239, 240, 1199, 1200, 1440, 5234, 10000, 1_800_000_001]) {
        for (const calm of [0, 0.15, 0.3, 0.6, 1]) {
          expect(shimmerFrame(time, x, y, kind, calm)).toBe(reference.shimmerFrame(time, x, y, kind, calm));
        }
      }
    }
  }
  for (const weather of ['clear', 'cloudy', 'rain', 'storm', 'fog', 'unknown']) {
    expect(shimmerCalm(weather)).toBe(reference.shimmerCalm(weather));
  }
});

it.each([
  ['interior', ['~~~', '~~~', '~~~'], undefined, true],
  ['river edge', ['~~~', '.~~', '~~~'], undefined, true],
  ['bank corner', ['.~~', '.~~', '...'], undefined, true],
  ['puddle', ['...', '.~.', '...'], undefined, false],
  ['stream', ['.~.', '.~.', '.~.'], undefined, true],
  ['end of a stream', ['.~.', '.~.', '...'], undefined, false],
  ['dry centre', ['~~~', '~.~', '~~~'], undefined, false],
  ['bridge', ['~~~', '~~~', '~~~'], { kind: 'bridge' }, false],
  ['rowboat', ['~~~', '~~~', '~~~'], { kind: 'rowboat' }, false],
  ['spring', ['~~~', '~~~', '~~~'], { kind: 'spring' }, false],
] as const)('checks open water for %s', (_name, depths, feature, expected) => {
  const tiles = {
    waterAt: (x: number, y: number) => depths[y]?.[x] === '~' ? 1 : 0,
    featureAt: (x: number, y: number) => x === 1 && y === 1 ? feature : undefined,
  };
  expect(isOpenWater(tiles, 1, 1)).toBe(expected);
});
