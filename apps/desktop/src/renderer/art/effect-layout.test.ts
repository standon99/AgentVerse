import { describe, expect, it } from 'vitest';
import { effectLayout, visualCentre } from './effect-layout.js';

describe('effectLayout', () => {
  it('joins the halves of a ring that the manifest lists as separate 32 px frames', () => {
    expect(effectLayout('water_ripple', { file: 'x.png', frameSize: [32, 32], frames: 4 })).toEqual({ frameW: 64, frameH: 32, count: 2 });
  });

  it('follows a manifest that is already right, and leaves other effects alone', () => {
    expect(effectLayout('water_ripple', { file: 'x.png', frameSize: [64, 32], frames: 2 })).toEqual({ frameW: 64, frameH: 32, count: 2 });
    expect(effectLayout('sparkle', { file: 'x.png', frameSize: [32, 32], frames: 4 })).toEqual({ frameW: 32, frameH: 32, count: 4 });
  });
});

describe('visualCentre', () => {
  it('is the middle of the painted pixels, to a whole pixel', () => {
    // The ripple's first ring: columns 20..42, rows 24..29 of a 64 x 32 frame.
    expect(visualCentre({ x0: 20, y0: 24, x1: 42, y1: 29 })).toEqual({ x: 32, y: 27 });
  });
});
