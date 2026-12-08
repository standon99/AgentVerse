import type { Point } from '../core/geometry.js';
import type { MapView } from '../world/map-view.js';

/** Characters per kind. Data, so a theme with new kinds supplies its own table. */
export interface GlyphTable {
  readonly ground: Readonly<Record<string, string>>;
  readonly features: Readonly<Record<string, string>>;
  readonly shallowWater: string;
  readonly deepWater: string;
  readonly villager: string;
  /** One glyph per animal species, drawn over the ground and features. */
  readonly animals: Readonly<Record<string, string>>;
  readonly unknown: string;
}

export const DEFAULT_GLYPHS: GlyphTable = {
  ground: { grass: '.', meadow: '.', dirt: '_', sand: ':', stone: '^', road: '#', tilled_soil: '"' },
  features: {
    tree: 'T',
    young_tree: 't',
    sapling: ',',
    stump: '%',
    rock: 'o',
    pebbles: "'",
    bush: 'b',
    bare_bush: ';',
    flowers: '*',
    dam: 'D',
    spring: 'S',
    bridge: 'B',
    wall: 'W',
    gate: 'G',
    fence: 'F',
    crop_seedling: 'v',
    crop_growing: 'y',
    crop_ripe: 'Y',
    hut: 'h',
    storehouse: 'H',
    town_hall: 'C',
    shop: 'P',
    tavern: 'V',
    townhouse: 'N',
    cottage: 'g',
    house: 'j',
    courtyard_house: 'z',
    workshop: 'K',
    campfire: 'i',
    library: '0',
    watchtower: 'U',
    stone_keep: 'Z',
    quarry: 'q',
    mine: 'm',
    fountain: 'Q',
    statue: 'J',
    bench: 'L',
    signpost: 'I',
    hay_bale: 'A',
    barrel: 'a',
    crate: 'r',
    sacks: 's',
    woodpile: 'p',
    flower_planter: 'f',
    scarecrow: 'x',
    cart: 'R',
    wagon: 'X',
    rowboat: 'E',
    well: 'O',
    market_stall: 'M',
    lamp_post: '!',
    construction_site: '&',
    placeholder: '+',
  },
  shallowWater: '~',
  deepWater: '=',
  villager: '@',
  animals: { chicken: 'c', sheep: 'e', cow: 'w', dog: 'd', cat: 'k', duck: 'u', rabbit: 'n', fox: 'l' },
  unknown: '?',
};

export interface AsciiOptions {
  readonly villagers?: readonly Point[];
  /** Animals to draw (below villagers, above the map). */
  readonly animals?: readonly { readonly x: number; readonly y: number; readonly species: string }[];
  /** Overrides per tile (by `y * width + x`), drawn on top of everything. */
  readonly marks?: ReadonlyMap<number, string>;
}

/** Draws a map as text, one character per tile. For terminals, logs and test failures. */
export class AsciiMap {
  private readonly glyphs: GlyphTable;

  constructor(glyphs: GlyphTable = DEFAULT_GLYPHS) {
    this.glyphs = glyphs;
  }

  render(map: MapView, options: AsciiOptions = {}): string[] {
    const people = new Set((options.villagers ?? []).map((p) => p.y * map.width + p.x));
    const beasts = new Map<number, string>();
    for (const a of options.animals ?? []) beasts.set(a.y * map.width + a.x, this.glyphs.animals[a.species] ?? this.glyphs.unknown);
    const rows: string[] = [];
    for (let y = 0; y < map.height; y++) {
      let row = '';
      for (let x = 0; x < map.width; x++) {
        const i = y * map.width + x;
        row += options.marks?.get(i) ?? (people.has(i) ? this.glyphs.villager : (beasts.get(i) ?? this.tile(map, x, y)));
      }
      rows.push(row);
    }
    return rows;
  }

  /** Two renders side by side with a gap, each row prefixed with its y. */
  sideBySide(left: readonly string[], right: readonly string[], gap = '   '): string[] {
    return left.map((row, y) => `${String(y).padStart(2)} ${row}${gap}${right[y] ?? ''}`);
  }

  legend(): string {
    const g = this.glyphs;
    const features = Object.entries(g.features)
      .map(([k, c]) => `${c} ${k.replace(/_/g, ' ')}`)
      .join('  ');
    const ground = Object.entries(g.ground)
      .map(([k, c]) => `${c} ${k}`)
      .join('  ');
    const animals = Object.entries(g.animals)
      .map(([k, c]) => `${c} ${k}`)
      .join('  ');
    return `${g.villager} villager  ${g.shallowWater} shallow water  ${g.deepWater} deep water  ${g.unknown} custom or unknown\n${features}\n${ground}\nanimals: ${animals}`;
  }

  private tile(map: MapView, x: number, y: number): string {
    const f = map.featureAt(x, y);
    if (f !== undefined) return this.kindGlyph(this.glyphs.features, f.kind);
    const water = map.waterAt(x, y);
    if (water >= 2) return this.glyphs.deepWater;
    if (water === 1) return this.glyphs.shallowWater;
    return this.kindGlyph(this.glyphs.ground, map.groundAt(x, y));
  }

  private kindGlyph(table: GlyphTable['features'], kind: string): string {
    return Object.hasOwn(table, kind) ? (table[kind] ?? this.glyphs.unknown) : this.glyphs.unknown;
  }
}
