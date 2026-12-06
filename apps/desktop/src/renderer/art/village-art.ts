import { AssetLoader } from './asset-loader.js';
import { LookComposer } from './look-composer.js';
import { ART_THEME, type ArtTheme, type AssetManifest } from './manifest.js';
import { TerrainPainter } from './terrain-painter.js';
import { WorldSprites } from './world-sprites.js';

/**
 * Everything the village is drawn with, loaded up front: the manifest, the terrain sheet and
 * decals, the packed world sprites and the villager compositor. Villager looks themselves are
 * composed on demand by the compositor.
 */
export class VillageArt {
  private constructor(
    readonly manifest: AssetManifest,
    readonly theme: ArtTheme,
    readonly painter: TerrainPainter,
    /** Every terrain sheet by file: the main one and those of sets that name their own (road, tilled soil). */
    readonly terrainSheets: ReadonlyMap<string, HTMLImageElement>,
    readonly decals: ReadonlyMap<string, HTMLImageElement>,
    readonly sprites: WorldSprites,
    readonly looks: LookComposer,
  ) {}

  /** @param extras pictures drawn in code (status markers) to pack with the world sprites. */
  static async load(loader: AssetLoader, extras: ReadonlyMap<string, HTMLCanvasElement>): Promise<VillageArt> {
    const manifest = await loader.manifest();
    const theme = manifest.themes[ART_THEME];
    if (!theme) throw new Error(`No ${ART_THEME} art theme`);
    const decalFiles = [...new Set(Object.values(manifest.terrain.grounds).flatMap((ground) => [
      ...(ground.decals?.files ?? []),
      ...(ground.detail ?? []).flatMap((layer) => layer.pieces.map(({ file }) => file)),
    ]))];
    const sheetFiles = [...new Set([manifest.terrain.sheet, ...Object.values(manifest.terrain.sets).flatMap((set) => (set.sheet ? [set.sheet] : []))])];
    const [sheetImages, decalImages, sprites] = await Promise.all([
      Promise.all(sheetFiles.map((file) => loader.image(file))),
      Promise.all(decalFiles.map((file) => loader.image(file))),
      WorldSprites.build(manifest, loader, extras),
    ]);
    const terrainSheets = new Map(sheetFiles.map((file, i) => [file, sheetImages[i] as HTMLImageElement]));
    const decals = new Map(decalFiles.map((file, i) => [file, decalImages[i] as HTMLImageElement]));
    return new VillageArt(manifest, theme, new TerrainPainter(manifest, ART_THEME), terrainSheets, decals, sprites, new LookComposer(manifest, loader));
  }
}
