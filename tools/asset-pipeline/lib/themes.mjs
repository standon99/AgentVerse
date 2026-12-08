// A theme maps the simulation's kinds (packages/sim/src/world/kinds.ts:
// ground grass/meadow/dirt/sand/stone; features sapling, young_tree, tree,
// stump, rock, pebbles, bush, bare_bush, flowers, dam, spring) to art.
// Lists mean "pick one per tile, deterministically from the tile position".
// sapling, young_tree and tree lists have the same length and order (growthFamilies):
// pick the index once per tile and a growing tree keeps its species.
// Town kinds (also in packages/sim): ground road, tilled_soil; features crop_seedling,
// crop_growing, crop_ripe, hut, storehouse, well, market_stall, lamp_post, town_hall (sprites);
// wall, fence, gate, bridge, construction_site (connectors: pieces chosen from neighbours).
// City kinds: shop, tavern, townhouse, workshop, watchtower, stone_keep, quarry (buildings);
// fountain, statue, bench, signpost, hay_bale, cart, wagon, rowboat (props); animals chicken,
// duck, cat, dog, sheep, cow (sprite sheets with colour variants: pick one per animal, by id hash).
import { naturePieces } from './build-nature.mjs';

const growthFamilies = naturePieces.filter(({ kind }) => kind === 'tree').flatMap(({ id, family, weight }) => {
  const prefix = family === 'conifer' ? 'tree.pine' : 'tree.round';
  return Array.from({ length: weight }, () => ({ sapling: `${prefix}_sapling`, young: `${prefix}_young`, mature: id }));
});
const natureList = (theme) => naturePieces.filter((piece) => piece.theme === theme).map(({ id }) => id);

export const THEMES = {
  medieval: {
    name: 'Medieval village (LPC Revised, summer)',
    ground: { grass: 'grass', meadow: 'meadow', dirt: 'dirt', sand: 'sand', stone: 'stone', road: 'road', tilled_soil: 'tilled_soil' },
    features: {
      sapling: growthFamilies.map(({ sapling }) => sapling),
      young_tree: growthFamilies.map(({ young }) => young),
      tree: growthFamilies.map(({ mature }) => mature),
      crop_seedling: ['crop.seedling'],
      crop_growing: ['crop.growing'],
      crop_ripe: ['crop.ripe'],
      hut: ['hut'],
      cottage: ['cottage'],
      house: ['house'],
      courtyard_house: ['courtyard_house'],
      storehouse: ['storehouse'],
      well: ['well'],
      market_stall: ['market_stall'],
      lamp_post: ['lamp_post'],
      town_hall: ['town_hall'],
      stump: natureList('stump'),
      rock: ['rock.large', 'rock.medium', 'rock.large_grey', 'rock.medium_grey', 'rock.small', ...natureList('rock')],
      pebbles: ['rock.pebbles', 'rock.pebbles_grey'],
      bush: natureList('bush'),
      bare_bush: natureList('bare_bush'),
      flowers: ['flowers.0', 'flowers.1', 'flowers.2', 'flowers.3', 'flowers.4', 'flowers.5'],
      dam: ['dam.row.lone'],
      spring: ['spring'],
      shop: ['shop'],
      library: ['library'],
      tavern: ['tavern'],
      townhouse: ['townhouse'],
      workshop: ['workshop'],
      watchtower: ['watchtower'],
      stone_keep: ['stone_keep'],
      quarry: ['quarry'],
      mine: ['mine'],
      fountain: ['fountain'],
      statue: ['statue'],
      bench: ['bench'],
      campfire: ['campfire'],
      signpost: ['signpost'],
      hay_bale: ['hay_bale'],
      barrel: ['barrel'],
      crate: ['crate'],
      sacks: ['sacks'],
      woodpile: ['woodpile'],
      flower_planter: ['flower_planter'],
      scarecrow: ['scarecrow'],
      cart: ['cart'],
      wagon: ['wagon'],
      rowboat: ['rowboat'],
    },
    connectors: { wall: 'wall_stone', fence: 'fence_wood', gate: 'gate_wood', bridge: 'bridge_wood', dam: 'dam', construction_site: 'construction' },
    growthFamilies,
    treeShadow: 'shadow.tree',
    animals: {
      chicken: { sprite: 'chicken', variants: ['white', 'brown'] },
      duck: { sprite: 'duck', variants: ['white', 'mallard'] },
      rabbit: { sprite: 'rabbit', variants: ['brown'] },
      fox: { sprite: 'fox', variants: ['red'] },
      cat: { sprite: 'cat', variants: ['ginger', 'black', 'grey'] },
      dog: { sprite: 'dog', variants: ['brown', 'collie', 'golden'] },
      sheep: { sprite: 'sheep', variants: ['cream', 'dark'] },
      cow: { sprite: 'cow', variants: ['holstein', 'brown'] },
    },
    buildings: ['house.brick_large', 'house.brick_small'],
    presets: ['knight', 'office_worker', 'night_hero', 'wizard', 'pirate', 'chef', 'farmer', 'professor', 'ninja', 'royalty', 'blacksmith', 'explorer', 'viking', 'admiral', 'festive_elf', 'villager'],
  },
};
