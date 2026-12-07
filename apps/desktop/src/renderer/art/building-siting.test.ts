import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { STOCK_PLACEABLES } from '@agent-village/sim';
import { expect, it } from 'vitest';

const repo = resolve(import.meta.dirname, '../../../../..');
const manifest = JSON.parse(readFileSync(resolve(repo, 'assets/manifest.json'), 'utf8')) as {
  buildings: Record<string, { anchor: [number, number]; footprintSize: [number, number] }>;
};

it('matches stock building siting rows to the height above the sprite footprint', () => {
  const checked: string[] = [];
  for (const { id, siting } of STOCK_PLACEABLES) {
    const rules = siting.map(({ rule }) => rule);
    const besideRoad = rules.find((rule) => rule.type === 'beside_road');
    if (besideRoad?.rise === undefined) continue;
    const sprite = manifest.buildings[id];
    expect(sprite, id).toBeDefined();
    const { anchor, footprintSize } = sprite!;
    const rise = Math.ceil((anchor[1] - footprintSize[1] * 32) / 32);
    if (id === 'courtyard_house') expect(rise).toBe(3);
    checked.push(id);
    expect(besideRoad.rise, id).toBe(rise);
    expect(rules.find((rule) => rule.type === 'back_clear')?.rows, id).toBe(rise);
  }
  expect(checked).toEqual(expect.arrayContaining(['hut', 'cottage', 'house', 'courtyard_house']));
});
