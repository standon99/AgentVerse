import { describe, expect, it } from 'vitest';
import { FrameMeter } from './frame-meter.js';

describe('FrameMeter', () => {
  it('reports nothing while stopped, then one sample per 3 second window', () => {
    const samples: number[] = [];
    const meter = new FrameMeter((fps) => samples.push(fps));
    meter.note(1000);
    meter.note(4000);
    expect(samples).toEqual([]);
    expect(meter.sampling).toBe(false);

    meter.start(0);
    for (let i = 1; i <= 29; i++) meter.note(i * 100);
    expect(samples).toEqual([]);
    meter.note(3000);
    expect(samples).toEqual([10]);

    meter.stop();
    meter.note(9000);
    expect(samples).toEqual([10]);
    expect(meter.sampling).toBe(false);
  });
});
