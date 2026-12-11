import { World } from '@agentverse/sim';
import { describe, expect, it } from 'vitest';
import { parseScenario } from './simulated-bridge.js';
import { buildStarter } from './starter-scenario.js';

describe('the starter preview scenario', () => {
  it('selects starter by URL and prepares a finished world', () => {
    expect(parseScenario('?scenario=starter')).toBe('starter');
    const world = buildStarter(World.generate({ seed: 3, width: 64, height: 40, villagerCount: 8 })).growMap();
    expect(world.features().map(({ kind }) => kind)).toEqual(expect.arrayContaining(['town_hall', 'fountain', 'bridge', 'gate']));
    expect(world.sites()).toHaveLength(0);
  });
});