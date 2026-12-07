import { Container, Sprite, type Texture } from 'pixi.js';
import type { Ambience } from '../game/performance.js';
import { isOpenWater, shimmerCalm, shimmerFrame, shimmerKind, shimmerOffset, type ShimmerKind } from '../game/water-shimmer.js';
import { TILE_PX } from '../game/world-geometry.js';
import type { WorldState } from '../game/world-state.js';
import type { ViewBounds } from './tall-trees.js';

interface ShimmerTile {
  readonly x: number;
  readonly y: number;
  readonly kind: ShimmerKind;
  readonly sprite: Sprite;
}

const UPDATE_INTERVAL_MS = 125;

/** Keeps shimmer sprites for the current view and reuses them as the camera moves. */
export class WaterShimmer {
  readonly container = new Container();
  private readonly pool: Sprite[] = [];
  private tiles = new Map<string, ShimmerTile>();
  private readonly visibleTiles: ShimmerTile[] = [];
  private bounds: ViewBounds | undefined;
  private lastUpdate = -Infinity;

  constructor(
    private readonly world: WorldState,
    private readonly textures: Readonly<Record<ShimmerKind, readonly Texture[]>>,
  ) {}

  invalidate(): void {
    this.bounds = undefined;
  }

  update(view: ViewBounds, timeMs: number, weather: string, ambience: Ambience): void {
    this.container.visible = !ambience.reducedMotion && ambience.shimmerCalm > 0;
    if (!this.container.visible) return;

    const left = Math.floor(view.left / TILE_PX);
    const top = Math.floor(view.top / TILE_PX);
    const right = Math.ceil(view.right / TILE_PX) - 1;
    const bottom = Math.ceil(view.bottom / TILE_PX) - 1;
    if (!this.bounds || left !== this.bounds.left || top !== this.bounds.top
      || right !== this.bounds.right || bottom !== this.bounds.bottom) {
      this.rebuild({ left, top, right, bottom });
    }

    if (this.visibleTiles.length === 0) return;
    const now = performance.now();
    if (now - this.lastUpdate < UPDATE_INTERVAL_MS) return;
    this.lastUpdate = now;
    const calm = shimmerCalm(weather) * ambience.shimmerCalm;
    for (const { x, y, kind, sprite } of this.visibleTiles) {
      const texture = this.textures[kind][shimmerFrame(timeMs, x, y, kind, calm)];
      if (texture && sprite.texture !== texture) sprite.texture = texture;
      const visible = texture !== undefined;
      if (sprite.visible !== visible) sprite.visible = visible;
    }
  }

  private rebuild(bounds: ViewBounds): void {
    this.bounds = bounds;
    const { left, top, right, bottom } = bounds;
    const previous = this.tiles;
    this.tiles = new Map();
    this.visibleTiles.length = 0;
    const added: { key: string; x: number; y: number; kind: ShimmerKind }[] = [];
    const keep = (key: string, tile: ShimmerTile) => {
      this.tiles.set(key, tile);
      const { x, y, sprite } = tile;
      if (x >= left && x <= right && y >= top && y <= bottom) this.visibleTiles.push(tile);
      else if (sprite.visible) sprite.visible = false;
    };
    // Scan only the view and its one-tile margin, clamped to the map.
    for (let y = Math.max(0, top - 1); y <= Math.min(this.world.height - 1, bottom + 1); y++) {
      for (let x = Math.max(0, left - 1); x <= Math.min(this.world.width - 1, right + 1); x++) {
        const kind = shimmerKind(x, y);
        if (!kind || this.textures[kind].length === 0 || !isOpenWater(this.world, x, y)) continue;
        const key = `${x},${y}`;
        const tile = previous.get(key);
        if (tile) {
          previous.delete(key);
          keep(key, tile);
        } else {
          added.push({ key, x, y, kind });
        }
      }
    }
    for (const { sprite } of previous.values()) {
      sprite.visible = false;
      this.pool.push(sprite);
    }
    for (const { key, x, y, kind } of added) {
      const sprite = this.pool.pop() ?? this.addSprite();
      const offset = shimmerOffset(x, y, kind);
      sprite.position.set(x * TILE_PX + offset.x, y * TILE_PX + offset.y);
      keep(key, { x, y, kind, sprite });
    }
  }

  private addSprite(): Sprite {
    const sprite = new Sprite();
    sprite.visible = false;
    this.container.addChild(sprite);
    return sprite;
  }
}
