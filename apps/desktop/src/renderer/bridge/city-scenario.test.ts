import { World } from '@agent-village/sim';
import { describe, expect, it } from 'vitest';
import { buildCity } from './city-scenario.js';

describe('the city preview scenario', () => {
  const logs: string[] = [];
  const world = buildCity(World.generate({ seed: 3, villagerCount: 8 }), (line) => logs.push(line));
  const kinds = new Set(world.features().map((f) => f.kind));

  it('has every new building and prop for seed 3, or says in one line which it skipped', () => {
    const wanted = ['shop', 'tavern', 'townhouse', 'workshop', 'watchtower', 'stone_keep', 'quarry', 'fountain', 'statue', 'bench', 'signpost', 'hay_bale', 'cart', 'wagon', 'rowboat'];
    for (const kind of wanted) {
      const skipped = logs.some((line) => line.includes(kind.replace('_', ' ')) || (kind === 'stone_keep' && line.includes('keep')) || (kind === 'hay_bale' && line.includes('hay')));
      expect(kinds.has(kind) || skipped, kind).toBe(true);
    }
    expect(logs.every((line) => line.startsWith('City scenario: no '))).toBe(true);
  });

  it('keeps the town and adds animals of every species it could place', () => {
    for (const kind of ['town_hall', 'hut', 'bridge', 'gate']) expect(kinds, kind).toContain(kind);
    const species = new Set(world.animals().map((a) => a.species));
    for (const s of ['sheep', 'cow', 'chicken', 'dog', 'cat', 'duck']) expect(species.has(s) || logs.some((l) => l.includes(s === 'chicken' ? 'hen' : s)), s).toBe(true);
  });

  it('is the same for the same seed, and leaves nothing half built but the town\'s hut', () => {
    const again = buildCity(World.generate({ seed: 3, villagerCount: 8 }), () => undefined);
    expect(JSON.stringify(again.snapshot().features)).toBe(JSON.stringify(world.snapshot().features));
    expect(world.sites()).toHaveLength(1);
  });
});
