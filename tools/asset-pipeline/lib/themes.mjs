// A theme maps the simulation's kinds (packages/sim/src/world/kinds.ts:
// ground grass/meadow/dirt/sand/stone; features sapling, young_tree, tree,
// stump, rock, pebbles, bush, bare_bush, flowers, dam, spring) to art.
// Lists mean "pick one per tile, deterministically from the tile position".
export const THEMES = {
  medieval: {
    name: 'Medieval village (LPC Revised, summer)',
    ground: { grass: 'grass', meadow: 'meadow', dirt: 'dirt', sand: 'sand', stone: 'stone' },
    features: {
      sapling: ['tree.sapling', 'tree.sapling_leafy'],
      young_tree: ['tree.young_cypress', 'tree.young_pine'],
      tree: ['tree.round_a', 'tree.round_b', 'tree.tall', 'tree.pine', 'tree.pine_tall'],
      stump: ['tree.stump'],
      rock: ['rock.large', 'rock.medium', 'rock.large_grey', 'rock.medium_grey', 'rock.small'],
      pebbles: ['rock.pebbles', 'rock.pebbles_grey'],
      bush: ['bush.berry'],
      bare_bush: ['bush.bare'],
      flowers: ['flowers.0', 'flowers.1', 'flowers.2', 'flowers.3', 'flowers.4', 'flowers.5'],
      dam: ['dam.planks'],
      spring: ['spring'],
    },
    treeShadow: 'shadow.tree',
    buildings: ['house.brick_large', 'house.brick_small'],
    presets: ['knight', 'office_worker', 'night_hero', 'wizard', 'pirate', 'chef', 'farmer', 'professor', 'ninja', 'royalty', 'blacksmith', 'explorer', 'viking', 'admiral', 'festive_elf', 'villager'],
  },
};
