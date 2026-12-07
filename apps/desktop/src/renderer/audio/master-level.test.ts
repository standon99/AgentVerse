import { describe, expect, it } from 'vitest';
import { MasterLevel } from './master-level.js';

function param() {
  const calls: string[] = [];
  return {
    calls,
    value: 0,
    setValueAtTime: (value: number, time: number) => calls.push(`set ${value.toFixed(2)} ${time}`),
    linearRampToValueAtTime: (value: number, time: number) => calls.push(`ramp ${value} ${time}`),
    exponentialRampToValueAtTime: () => undefined,
    cancelScheduledValues: () => calls.push('cancel'),
  };
}

describe('master level', () => {
  it('ramps from the level reached so far when a ramp is interrupted', () => {
    const level = new MasterLevel(0.4);
    const gain = param();
    level.ramp(gain, 10, 0, 0.1);
    expect(level.at(10.05)).toBeCloseTo(0.2);
    expect(level.at(11)).toBe(0);
    gain.calls.length = 0;
    level.ramp(gain, 10.05, 0.4, 1);
    expect(gain.calls).toEqual(['cancel', 'set 0.20 10.05', 'ramp 0.4 11.05']);
  });

  it('jumps without a ramp before a context exists', () => {
    const level = new MasterLevel(0.4);
    level.set(0);
    expect(level.at(123)).toBe(0);
  });
});
