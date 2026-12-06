import type { Material } from './painter.js';

/**
 * Shading ramps for the procedural artist, dark to light, picked from the master palette by eye
 * so neighbouring steps read as one material. Several mix two of the kit's ramps where one alone is
 * too short (the palette has 3 sand steps, for instance).
 */
export const MATERIALS = {
  stone: [14, 15, 16, 17, 18],
  darkStone: [24, 25, 14, 15, 16],
  sandstone: [37, 13, 38, 39, 35],
  marble: [16, 17, 47, 48, 49],
  brick: [19, 20, 21, 23],
  wood: [10, 11, 12, 13],
  darkWood: [1, 10, 11, 12],
  paleWood: [11, 12, 13, 38, 39],
  roofRed: [27, 28, 20, 21],
  slate: [24, 2, 25, 26, 14],
  iron: [24, 2, 25, 26, 14],
  steel: [25, 14, 15, 16, 18],
  gold: [12, 39, 34, 35, 36],
  bronze: [10, 11, 12, 13, 38],
  patina: [3, 43, 44, 45],
  foliage: [8, 3, 9, 6, 7],
  grass: [4, 5, 6, 7],
  water: [29, 30, 31, 32, 33],
  spray: [32, 33, 45, 46, 49],
  fire: [41, 20, 42, 34, 36],
  glow: [34, 35, 36, 49],
  soil: [37, 13, 38, 39],
  canvas: [22, 47, 48, 49],
} as const satisfies Record<string, Material>;

export type MaterialName = keyof typeof MATERIALS;

/** Cloth and paint colours: what a request's colour words become. */
export const CLOTHS = {
  red: [27, 41, 20, 21],
  orange: [41, 20, 42, 23],
  yellow: [39, 34, 35, 36],
  gold: [12, 39, 34, 36],
  green: [3, 5, 6, 7],
  teal: [29, 31, 32, 33],
  blue: [8, 43, 44, 45],
  sky: [43, 44, 45, 46],
  purple: [40, 25, 26, 22],
  pink: [20, 21, 23, 36],
  white: [17, 47, 48, 49],
  black: [24, 2, 25, 26],
  brown: [10, 11, 12, 13],
  grey: [14, 15, 16, 18],
} as const satisfies Record<string, Material>;

export type ClothName = keyof typeof CLOTHS;

/** Colour words people use, to the nearest cloth. Purple and pink have no true match in the palette, so they come out muted. */
export const COLOUR_WORDS: Readonly<Record<string, ClothName>> = {
  red: 'red', crimson: 'red', scarlet: 'red', ruby: 'red', maroon: 'red',
  orange: 'orange', amber: 'orange', copper: 'orange', rust: 'orange',
  yellow: 'yellow', lemon: 'yellow', cream: 'yellow',
  gold: 'gold', golden: 'gold',
  green: 'green', emerald: 'green', lime: 'green', forest: 'green',
  teal: 'teal', cyan: 'teal', turquoise: 'teal', aqua: 'teal',
  blue: 'blue', navy: 'blue', azure: 'sky', cobalt: 'blue', sapphire: 'blue', sky: 'sky', light_blue: 'sky',
  purple: 'purple', violet: 'purple', royal: 'purple', plum: 'purple', lilac: 'purple',
  pink: 'pink', rose: 'pink', salmon: 'pink',
  white: 'white', ivory: 'white', silver: 'white', snow: 'white',
  black: 'black', dark: 'black', ebony: 'black', shadow: 'black',
  brown: 'brown', tan: 'brown',
  grey: 'grey', gray: 'grey',
};

/** Material words, to the material a structure is built from. */
export const MATERIAL_WORDS: Readonly<Record<string, MaterialName>> = {
  stone: 'stone', granite: 'stone', rock: 'stone', cobble: 'stone',
  dark: 'darkStone', obsidian: 'darkStone', basalt: 'darkStone', black: 'darkStone',
  sandstone: 'sandstone', sand: 'sandstone', desert: 'sandstone', clay: 'sandstone',
  marble: 'marble', white: 'marble', ivory: 'marble',
  brick: 'brick', bricks: 'brick', red: 'brick',
  wood: 'wood', wooden: 'wood', timber: 'wood', log: 'wood', plank: 'wood', oak: 'wood',
  iron: 'iron', metal: 'iron', steel: 'steel', silver: 'steel',
  gold: 'gold', golden: 'gold',
  bronze: 'bronze', brass: 'bronze', copper: 'bronze',
  verdigris: 'patina', patina: 'patina', jade: 'patina',
};

/** Cloths that look good on flags, tents and awnings when the request names none. */
export const FESTIVE_CLOTHS: readonly ClothName[] = ['red', 'blue', 'yellow', 'green', 'white', 'orange', 'teal', 'purple'];
