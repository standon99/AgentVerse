import type { Point } from '../core/geometry.js';

/** Who caused something. `world` is generation and natural change; the rest are intent sources. */
export type Placer = 'world' | 'user' | 'director' | 'autonomy';

/** A dam runs along a row (east-west) or down a column (north-south). */
export type DamAxis = 'row' | 'column';

/**
 * One tile of a dam, stored on the feature so the water is a pure function of the saved world.
 * `crest` is the top of the whole dam. The spillway tile is the opening, one level under the crest.
 * `holding` is false while any tile is still a construction site: a half-built dam holds nothing.
 */
export interface DamState {
  readonly group: string;
  readonly crest: number;
  readonly spillway: boolean;
  readonly axis: DamAxis;
  readonly holding: boolean;
}

/** The part of a dam a construction site remembers until the tile is finished. */
export type DamSite = Omit<DamState, 'holding'>;

/**
 * What a construction site still needs. Lives on the `construction_site` feature, so it is saved,
 * moved and removed with it.
 */
export interface SiteState {
  /** The placement request it came from; one request may make several sites (a road). */
  readonly placementId: string;
  /** Placeable id this piece is built as ("bridge" for the water tiles of a road). */
  readonly placeable: string;
  /** Placeable id of the whole request ("road"). */
  readonly partOf: string;
  /** What it turns into when done: a feature over the site's footprint, or ground under it. */
  readonly becomes: { readonly feature: string } | { readonly ground: string };
  readonly needs: Readonly<Record<string, number>>;
  delivered: Record<string, number>;
  workLeftMs: number;
  readonly workTotalMs: number;
  /** Set when this site is one tile of a dam, until the tile is finished. */
  readonly dam?: DamSite;
}

/** One thing on one or more tiles. Mutable inside the simulation; outsiders see `FeatureView`. */
export interface Feature {
  readonly id: string;
  kind: string;
  /** Anchor: the top-left tile of the footprint. */
  x: number;
  y: number;
  /** Footprint width and height in tiles. */
  w: number;
  h: number;
  /** Harvests left before the kind's `harvest.leaves` replaces it. */
  usesLeft: number;
  placedBy: Placer;
  /** Simulation time of the next natural change (growth, rot), or null for none. */
  changeAtMs: number | null;
  /**
   * Which of a kind's pictures it is drawn with (a tree's species): fixed when the feature comes
   * into being and kept through growing, moving, saving and loading. Absent on features made
   * before variants existed, which are drawn from their tile as they always were.
   */
  readonly variant?: number;
  site?: SiteState;
  cartLoad?: Readonly<Record<string, number>>;
  /** Set on a finished dam tile. Water reads it; the view reads the spillway and the axis. */
  dam?: DamState;
  /** The plan this tile will join when all of its new tiles are built. */
  pendingDam?: DamSite;
}

export type FeatureView = Readonly<Omit<Feature, 'site'>> & { readonly site?: Readonly<SiteState> };

/** A deep copy safe to hand out: callers cannot reach into the live site state. */
export function copyFeature(f: Feature | FeatureView): Feature {
  const { site, dam, pendingDam, ...rest } = f;
  const copy: Feature = dam === undefined ? { ...rest } : { ...rest, dam: { ...dam } };
  if (f.cartLoad !== undefined) copy.cartLoad = { ...f.cartLoad };
  if (pendingDam !== undefined) copy.pendingDam = { ...pendingDam };
  if (site === undefined) return copy;
  const siteDam = site.dam === undefined ? {} : { dam: { ...site.dam } };
  return { ...copy, site: { ...site, needs: { ...site.needs }, delivered: { ...site.delivered }, ...siteDam } };
}

/** Every tile index a feature covers, row by row. */
export function footprintTiles(f: { x: number; y: number; w: number; h: number }, width: number): number[] {
  const out: number[] = [];
  for (let dy = 0; dy < f.h; dy++) for (let dx = 0; dx < f.w; dx++) out.push((f.y + dy) * width + f.x + dx);
  return out;
}

/**
 * The map: ground, elevation, water depth and features per tile. Plain storage with no rules;
 * `WorldEditor` applies the rules (protection, events, water recompute) around it.
 */
export class TileGrid {
  cartOccupies: (at: Point) => boolean = () => false;
  readonly width: number;
  readonly height: number;
  private readonly ground: string[];
  private readonly elevation: Int16Array;
  private readonly water: Uint8Array;
  /** 1 where the user painted the ground or elevation, which only the user may change again. */
  private readonly userTiles: Uint8Array;
  private readonly features: (Feature | undefined)[];
  private readonly byId = new Map<string, Feature>();
  private versionCounter = 0;
  private listCache: Feature[] | null = null;

  constructor(width: number, height: number, fillGround: string) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2) {
      throw new Error(`A map must be at least 2 x 2 whole tiles, got ${width} x ${height}.`);
    }
    this.width = width;
    this.height = height;
    const n = width * height;
    this.ground = new Array<string>(n).fill(fillGround);
    this.elevation = new Int16Array(n);
    this.water = new Uint8Array(n);
    this.userTiles = new Uint8Array(n);
    this.features = new Array<Feature | undefined>(n).fill(undefined);
  }

  get size(): number {
    return this.width * this.height;
  }

  /**
   * Increases on every change that can affect walking or landmarks. Movement plans remember the
   * version they were made at and are re-checked when it moves on.
   */
  get version(): number {
    return this.versionCounter;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  index(x: number, y: number): number {
    return y * this.width + x;
  }

  pointOf(index: number): Point {
    return { x: index % this.width, y: Math.floor(index / this.width) };
  }

  groundAt(x: number, y: number): string {
    return this.ground[this.index(x, y)] as string;
  }

  setGround(x: number, y: number, kind: string): void {
    this.ground[this.index(x, y)] = kind;
    this.versionCounter++;
  }

  elevationAt(x: number, y: number): number {
    return this.elevation[this.index(x, y)] as number;
  }

  setElevation(x: number, y: number, value: number): void {
    this.elevation[this.index(x, y)] = Math.round(value);
    this.versionCounter++;
  }

  waterAt(x: number, y: number): number {
    return this.water[this.index(x, y)] as number;
  }

  waterAtIndex(i: number): number {
    return this.water[i] as number;
  }

  /** Replaces all water depths at once; only the water system calls this. */
  setWaterDepths(depths: Uint8Array): void {
    this.water.set(depths);
    this.versionCounter++;
  }

  isUserTile(x: number, y: number): boolean {
    return this.userTiles[this.index(x, y)] === 1;
  }

  markUserTile(x: number, y: number, owned: boolean): void {
    this.userTiles[this.index(x, y)] = owned ? 1 : 0;
  }

  featureAt(x: number, y: number): Feature | undefined {
    return this.features[this.index(x, y)];
  }

  featureAtIndex(i: number): Feature | undefined {
    return this.features[i];
  }

  featureById(id: string): Feature | undefined {
    return this.byId.get(id);
  }

  /** All features in tile order (row by row), which keeps every scan deterministic. */
  allFeatures(): readonly Feature[] {
    // Listed once, at its anchor tile, so multi-tile features are not repeated. Cached until the
    // set of features or their places change; tile order keeps every scan deterministic.
    if (this.listCache === null) {
      const out: Feature[] = [];
      this.features.forEach((f, i) => {
        if (f !== undefined && f.y * this.width + f.x === i) out.push(f);
      });
      this.listCache = out;
    }
    return this.listCache;
  }

  get featureCount(): number {
    return this.byId.size;
  }

  /** Whether every tile of the footprint is on the map and free (or held by `ignore`). */
  fits(x: number, y: number, w: number, h: number, ignore?: Feature): boolean {
    if (!this.inBounds(x, y) || !this.inBounds(x + w - 1, y + h - 1)) return false;
    for (const i of footprintTiles({ x, y, w, h }, this.width)) {
      const f = this.features[i];
      if ((f !== undefined && f !== ignore) || this.cartOccupies(this.pointOf(i))) return false;
    }
    return true;
  }

  addFeature(feature: Feature): void {
    if (!this.inBounds(feature.x, feature.y) || !this.inBounds(feature.x + feature.w - 1, feature.y + feature.h - 1)) {
      throw new Error(`Feature ${feature.id} does not fit on the map at ${feature.x},${feature.y}.`);
    }
    if (this.byId.has(feature.id)) throw new Error(`Duplicate feature id ${feature.id}.`);
    const tiles = footprintTiles(feature, this.width);
    for (const i of tiles) if (this.features[i] !== undefined) throw new Error(`Tile ${i % this.width},${Math.floor(i / this.width)} already has a feature.`);
    for (const i of tiles) this.features[i] = feature;
    this.byId.set(feature.id, feature);
    this.listCache = null;
    this.versionCounter++;
  }

  removeFeature(feature: Feature): void {
    if (this.byId.get(feature.id) !== feature) return;
    for (const i of footprintTiles(feature, this.width)) if (this.features[i] === feature) this.features[i] = undefined;
    this.byId.delete(feature.id);
    this.listCache = null;
    this.versionCounter++;
  }

  /** Moves a feature's anchor (and with it the whole footprint). The caller checks `fits` first. */
  moveFeature(feature: Feature, x: number, y: number): void {
    for (const i of footprintTiles(feature, this.width)) if (this.features[i] === feature) this.features[i] = undefined;
    feature.x = x;
    feature.y = y;
    this.listCache = null;
    for (const i of footprintTiles(feature, this.width)) this.features[i] = feature;
    this.versionCounter++;
  }

  /** Restores the version counter from a snapshot, so movement plans compare exactly as before saving. */
  restoreVersion(version: number): void {
    this.versionCounter = version;
  }

  /** Records that a feature changed kind in place. */
  touch(): void {
    this.versionCounter++;
  }

  /** Raw arrays for snapshots and the water system. Callers must not mutate them. */
  groundArray(): readonly string[] {
    return this.ground;
  }

  elevationArray(): Int16Array {
    return this.elevation;
  }

  waterArray(): Uint8Array {
    return this.water;
  }

  userTileArray(): Uint8Array {
    return this.userTiles;
  }
}
