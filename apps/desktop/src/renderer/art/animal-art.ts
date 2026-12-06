import { animalFrame, animalPlacement, animalShadow, pickVariant } from './animals.js';
import type { AnimalDefinition, ArtTheme, AssetManifest, SheetDirection } from './manifest.js';
import { SHADOW, type AtlasFrame, type WorldSprites } from './world-sprites.js';

/** A rectangle of a sheet in the atlas. */
export interface SheetPicture {
  readonly sheet: AtlasFrame;
  readonly sx: number;
  readonly sy: number;
  readonly w: number;
  readonly h: number;
}

/** Joins the manifest's animals to the packed sheets: which colour, which rectangle, where it goes. */
export class AnimalArt {
  constructor(
    private readonly manifest: AssetManifest,
    private readonly theme: ArtTheme,
    private readonly sprites: WorldSprites,
  ) {}

  definition(species: string): AnimalDefinition | undefined {
    const sprite = this.theme.animals?.[species]?.sprite ?? species;
    return this.manifest.animals?.[sprite];
  }

  /** The animal's colour, chosen from its id among the variants the theme uses, so it never changes. */
  variant(species: string, id: string): string | undefined {
    const animal = this.definition(species);
    return animal ? pickVariant(animal, id, this.theme.animals?.[species]?.variants) : undefined;
  }

  /** Where the animal's ground point (world pixels) puts its picture. */
  placement(species: string, x: number, y: number): { left: number; top: number; sortKey: number } | undefined {
    const animal = this.definition(species);
    return animal ? animalPlacement(animal, x, y) : undefined;
  }

  picture(species: string, variant: string, animation: string, direction: SheetDirection, ms: number): SheetPicture | undefined {
    const animal = this.definition(species);
    const sheet = this.sprites.animalSheet(species, variant);
    if (!animal || !sheet || !animal.animations[animation]) return undefined;
    const f = animalFrame(animal, animation, direction, ms, variant);
    return { sheet, sx: f.sx, sy: f.sy, w: f.w, h: f.h };
  }

  shadow(species: string, direction: SheetDirection): SheetPicture | undefined {
    const animal = this.definition(species);
    const sheet = this.sprites.animalSheet(species, SHADOW);
    if (!animal || !sheet) return undefined;
    const f = animalShadow(animal, direction);
    return { sheet, sx: f.sx, sy: f.sy, w: f.w, h: f.h };
  }
}
