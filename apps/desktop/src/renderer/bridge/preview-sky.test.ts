import { describe, expect, it } from 'vitest';
import { SimClock, World } from '@agentverse/sim';
import { applyPreviewSky, parseSky } from './preview-sky.js';

describe('preview sky', () => {
  it('reads weather and time from the address, ignoring anything else', () => {
    expect(parseSky('?seed=3&weather=storm')).toEqual({ weather: 'storm' });
    expect(parseSky('?weather=fog&time=night')).toEqual({ weather: 'fog', time: 'night' });
    expect(parseSky('?weather=hail&time=noon')).toEqual({});
    expect(parseSky('')).toEqual({});
  });

  it('uses the simulation phase boundaries', () => {
    const phaseAt = (hour: number) => new SimClock({ dayLengthMs: 24, startHour: 0 }, hour).phase;
    expect([4.9, 5, 6.9, 7, 18.9, 19, 20.9, 21].map(phaseAt)).toEqual(['night', 'dawn', 'dawn', 'day', 'day', 'dusk', 'dusk', 'night']);
  });

  it('holds a preview phase as a Creative choice without stepping the world', () => {
    const world = World.generate({ seed: 47 });
    applyPreviewSky(world, parseSky('?weather=fog&time=night'));
    expect(world.mode).toBe('creative');
    expect(world.timeMs).toBe(0);
    expect(world.weather.kind).toBe('fog');
    world.step(world.clock.config.dayLengthMs);
    expect(world.clock).toMatchObject({ phase: 'night', heldPhase: 'night', hour: 1 });
  });
});
