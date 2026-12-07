import type { Rect } from '../core/geometry.js';
import type { World } from '../world.js';

const FEATURES: Readonly<Record<string, string>> = {
  tree: 'T', young_tree: 't', sapling: ',', stump: '%', rock: 'o', pebbles: ':',
  bush: 'b', bare_bush: 'j', flowers: '*', spring: 'S', bridge: '=', dam: 'D',
  hut: 'h', townhouse: 'u', cottage: 'E', house: 'J', courtyard_house: 'Y',
  town_hall: 'H', tavern: 'I', shop: 'P', storehouse: 'O',
  workshop: 'X', quarry: 'Q', mine: 'M', stone_keep: 'K', watchtower: 'V',
  well: 'w', fountain: 'U', market_stall: 'm', signpost: '+', lamp_post: 'l',
  bench: 'n', statue: 's', hay_bale: 'a', cart: 'c', wagon: 'g', rowboat: 'R',
  wall: 'W', fence: 'F', gate: 'G', crop_seedling: '1', crop_growing: '2',
  crop_ripe: '3', construction_site: 'C', barrel: 'B', crate: 'x', sacks: '$',
  woodpile: 'p', flower_planter: 'f', scarecrow: 'r',
};

const GROUND: Readonly<Record<string, string>> = {
  grass: '.', meadow: ';', dirt: '_', sand: '-', stone: '^', road: '#', tilled_soil: '"',
};

const ANIMALS: Readonly<Record<string, string>> = {
  chicken: 'e', sheep: 'q', cow: 'k', dog: 'z', cat: 'i', duck: 'd',
};

export function villageMap(world: World, bounds: Rect = {
  x0: 0, y0: 0, x1: world.map.width - 1, y1: world.map.height - 1,
}): { map: string; legend: string } {
  const rows: string[] = [];
  const symbols = new Set<string>();
  const animals = new Map(world.animals().map((animal) => [`${animal.x},${animal.y}`, ANIMALS[animal.species] ?? 'A']));
  const villagers = new Set(world.villagers().map(({ x, y }) => `${x},${y}`));
  for (let y = bounds.y0; y <= bounds.y1; y++) {
    let row = '';
    for (let x = bounds.x0; x <= bounds.x1; x++) {
      const feature = world.map.featureAt(x, y);
      const ground = world.map.groundAt(x, y);
      const at = `${x},${y}`;
      const symbol = feature !== undefined ? FEATURES[feature.kind] ?? '?' : animals.get(at) ??
        (villagers.has(at) ? '@' : undefined) ??
        (world.map.waterAt(x, y) > 0 ? '~' : GROUND[ground] ?? '?');
      symbols.add(symbol);
      row += symbol;
    }
    rows.push(row);
  }
  const legend = [...Object.entries(GROUND).map(([kind, symbol]) =>
    [kind === 'dirt' ? 'dirt path' : kind === 'meadow' ? 'meadow / pasture' : kind, symbol]),
    ...Object.entries(FEATURES), ...Object.entries(ANIMALS), ['water', '~'], ['villager', '@'],
    ['other animal', 'A'], ['custom or unknown', '?']]
    .filter(([, symbol]) => symbols.has(symbol!)).map(([kind, symbol]) => `${symbol} ${kind}`).join(', ');
  return { map: rows.join('\n'), legend };
}
