import type { Point } from '../core/geometry.js';

/** Who caused something. `world` is generation and natural change; the rest are intent sources. */
export type Placer = 'world' | 'user' | 'director' | 'autonomy';

/** One thing on one tile. Mutable inside the simulation; outsiders see `FeatureView`. */
export interface Feature {
  readonly id: string;
  kind: string;
  readonly x: number;
  readonly y: number;
  /** Harvests left before the kind's `harvest.leaves` replaces it. */
  usesLeft: number;
  placedBy: Placer;
  /** Simulation time of the next natural change (growth, rot), or null for none. */
  changeAtMs: number | null;
}

export type FeatureView = Readonly<Feature>;

/**
 * The map: ground, elevation, water depth and features per tile. Plain storage with no rules;
 * `WorldEditor` applies the rules (protection, events, water recompute) around it.
 */
export class TileGrid {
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
  allFeatures(): Feature[] {
    const out: Feature[] = [];
    for (const f of this.features) if (f !== undefined) out.push(f);
    return out;
  }

  get featureCount(): number {
    return this.byId.size;
  }

  addFeature(feature: Feature): void {
    const i = this.index(feature.x, feature.y);
    if (this.features[i] !== undefined) throw new Error(`Tile ${feature.x},${feature.y} already has a feature.`);
    if (this.byId.has(feature.id)) throw new Error(`Duplicate feature id ${feature.id}.`);
    this.features[i] = feature;
    this.byId.set(feature.id, feature);
    this.versionCounter++;
  }

  removeFeature(feature: Feature): void {
    const i = this.index(feature.x, feature.y);
    if (this.features[i] !== feature) return;
    this.features[i] = undefined;
    this.byId.delete(feature.id);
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
