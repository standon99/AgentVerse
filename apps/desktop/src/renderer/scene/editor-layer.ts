import { Container, Graphics, type Sprite } from 'pixi.js';
import type { TilePoint, WorldFeature } from '@agent-village/protocol';
import type { Surroundings } from '../art/feature-parts.js';
import type { Ghost, GhostState, Highlight } from '../editor/ghost.js';
import { POP_MS, POP_STEPS, SteppedGlide, steppedProgress } from '../editor/stepped.js';
import type { WorldState } from '../game/world-state.js';
import { TILE_PX } from '../game/world-geometry.js';

/** One sprite of a ghost, with the depth it sorts at among the ghost's own sprites. */
export interface GhostPart {
  readonly sprite: Sprite;
  readonly depth: number;
}

export interface EditorLayerDeps {
  readonly state: WorldState;
  /** Builds the real sprites of a feature, as the scene would place them (not added to any layer). */
  readonly makeParts: (feature: WorldFeature, around: Surroundings, artOrigin?: TilePoint) => readonly GhostPart[];
}

/** How see-through a ghost is: enough to read the ground and neighbours through it. */
const GHOST_ALPHA = 0.7;
/** The wash over the tiles a ghost covers. */
const WASH_ALPHA = 0.22;
/** How dark the shadow under a carried feature is. */
const SHADOW_ALPHA = 0.35;

interface Palette {
  readonly wash: Readonly<Record<GhostState, string>>;
  readonly tint: Readonly<Record<GhostState, string>>;
  readonly edge: string;
  readonly shadow: string;
}

/** The theme's colours for the editor's marks, read once: nothing here is a literal colour. */
function readPalette(): Palette {
  const style = getComputedStyle(document.documentElement);
  const get = (name: string): string => style.getPropertyValue(name).trim();
  return {
    wash: { allowed: get('--c-accent-hi'), caution: get('--c-gold-lo'), refused: get('--c-danger-hi') },
    tint: { allowed: get('--c-user-hi'), caution: get('--c-gold-lo'), refused: get('--c-danger-hi') },
    edge: get('--c-ink'),
    shadow: get('--c-ink'),
  };
}

/**
 * What the map editor draws over the village: the translucent ghost of what is about to be placed
 * or moved (real sprites, tinted by its preview state, with its tiles washed and outlined), the
 * eraser's highlight, and the shadow under a carried feature. Like the panels, things appear and
 * move in a few steps rather than smoothly. Rebuilds only when what is shown changes.
 */
export class EditorLayer {
  /** Washes and outlines, on the ground under everything that stands. */
  readonly ground = new Container();
  /** Ghost sprites, above the village. */
  readonly above = new Container();
  private readonly ghostWash = new Container();
  private readonly ghostOutline = new Graphics();
  private readonly ghostSprites = new Container({ sortableChildren: true });
  private readonly highlightOutline = new Graphics();
  private readonly liftShadow = new Graphics();
  private readonly palette: Palette;
  private ghostKey: string | undefined;
  private ghostOrigin: TilePoint = { x: 0, y: 0 };
  private ghostCount = 0;
  private ghostShownAt = 0;
  private glide = new SteppedGlide({ x: 0, y: 0 });
  private highlightKey: string | undefined;
  private highlightShownAt = 0;
  private shadowKey: string | undefined;
  private animating = false;

  constructor(private readonly deps: EditorLayerDeps) {
    this.palette = readPalette();
    this.ghostWash.addChild(this.ghostOutline);
    this.ground.addChild(this.liftShadow, this.ghostWash, this.highlightOutline);
    this.above.addChild(this.ghostSprites);
    this.ghostWash.visible = false;
    this.ghostSprites.visible = false;
  }

  /** Whether something is still moving, so the loop must keep drawing at full rate. */
  get isAnimating(): boolean {
    return this.animating;
  }

  /**
   * Shows `ghost` (undefined hides it). Moving to a tile with the same shape glides in steps; a
   * different shape (a run getting longer) is drawn where it is.
   */
  setGhost(ghost: Ghost | undefined, nowMs: number, instant: boolean): void {
    if (!ghost) {
      if (this.ghostKey !== undefined) {
        this.ghostKey = undefined;
        this.ghostWash.visible = false;
        this.ghostSprites.visible = false;
        this.clearGhostSprites();
      }
      return;
    }
    if (ghost.key !== this.ghostKey) {
      const appearing = this.ghostKey === undefined;
      const sameShape = !appearing && ghost.tiles.length === this.ghostCount;
      this.ghostKey = ghost.key;
      this.ghostCount = ghost.tiles.length;
      this.rebuildGhost(ghost);
      const origin = originOf(ghost.tiles);
      this.ghostOrigin = origin;
      const target = { x: origin.x * TILE_PX, y: origin.y * TILE_PX };
      if (appearing) {
        this.ghostShownAt = nowMs;
        this.glide = new SteppedGlide(target);
      } else {
        this.glide.moveTo(target, nowMs, instant || !sameShape);
      }
      this.ghostWash.visible = true;
      this.ghostSprites.visible = true;
    }
    this.positionGhost(nowMs, instant);
  }

  /** Marks the tiles of what the eraser is over; undefined hides it. */
  setHighlight(highlight: Highlight | undefined, nowMs: number): void {
    if (!highlight) {
      if (this.highlightKey !== undefined) {
        this.highlightKey = undefined;
        this.highlightOutline.clear();
      }
      return;
    }
    if (highlight.key !== this.highlightKey) {
      this.highlightKey = highlight.key;
      this.highlightShownAt = nowMs;
      this.highlightOutline.clear();
      drawTiles(this.highlightOutline, highlight.tiles, this.palette.wash.refused, this.palette.edge, WASH_ALPHA + 0.1);
    }
    this.highlightOutline.alpha = steppedProgress(nowMs - this.highlightShownAt, POP_MS, POP_STEPS);
    this.animating = this.animating || nowMs - this.highlightShownAt < POP_MS;
  }

  /** A soft shadow on the ground under a carried feature: `box` in world pixels, undefined for none. */
  setLiftShadow(box: { x: number; y: number; w: number; h: number } | undefined): void {
    const key = box ? `${box.x},${box.y},${box.w},${box.h}` : undefined;
    if (key === this.shadowKey) return;
    this.shadowKey = key;
    this.liftShadow.clear();
    if (!box) return;
    // A pill of three bars that do not overlap, so it reads as a round shadow at pixel size and darkens evenly.
    const inset = Math.min(6, box.w / 4);
    const cap = Math.min(2, Math.floor(box.h / 3));
    this.liftShadow
      .rect(box.x + inset, box.y, box.w - inset * 2, cap)
      .rect(box.x, box.y + cap, box.w, Math.max(1, box.h - cap * 2))
      .rect(box.x + inset, box.y + box.h - cap, box.w - inset * 2, cap)
      .fill({ color: this.palette.shadow, alpha: SHADOW_ALPHA });
  }

  /** Called once per frame before drawing; says whether anything is mid-step. */
  update(nowMs: number, instant: boolean): void {
    this.animating = false;
    if (this.ghostKey !== undefined) this.positionGhost(nowMs, instant);
    if (this.highlightKey !== undefined) {
      this.highlightOutline.alpha = steppedProgress(nowMs - this.highlightShownAt, POP_MS, POP_STEPS);
      this.animating = this.animating || nowMs - this.highlightShownAt < POP_MS;
    }
  }

  destroy(): void {
    this.ground.destroy({ children: true });
    this.above.destroy({ children: true });
  }

  private positionGhost(nowMs: number, instant: boolean): void {
    const at = this.glide.at(nowMs);
    const dx = Math.round(at.x - this.ghostOrigin.x * TILE_PX);
    const dy = Math.round(at.y - this.ghostOrigin.y * TILE_PX);
    this.ghostWash.position.set(dx, dy);
    this.ghostSprites.position.set(dx, dy);
    const pop = instant ? 1 : steppedProgress(nowMs - this.ghostShownAt, POP_MS, POP_STEPS);
    this.ghostWash.alpha = pop;
    this.ghostSprites.alpha = pop;
    this.animating = this.animating || this.glide.isMoving(nowMs) || pop < 1;
  }

  private rebuildGhost(ghost: Ghost): void {
    this.clearGhostSprites();
    const colour = this.palette.wash[ghost.state];
    this.ghostOutline.clear();
    drawTiles(this.ghostOutline, ghost.tiles, colour, this.palette.edge, WASH_ALPHA);
    const tint = this.palette.tint[ghost.state];
    const state = this.deps.state;
    const byTile = new Map<number, WorldFeature>();
    for (const feature of ghost.features) {
      for (let dy = 0; dy < (feature.h ?? 1); dy++) for (let dx = 0; dx < (feature.w ?? 1); dx++) byTile.set((feature.y + dy) * state.width + feature.x + dx, feature);
    }
    const here = (x: number, y: number): WorldFeature | undefined => (state.inBounds(x, y) ? byTile.get(y * state.width + x) : undefined);
    // A ghost wall joins its neighbours and a ghost bridge finds the water, as the real ones would.
    const around: Surroundings = {
      kindAt: (x, y) => here(x, y)?.kind ?? (state.inBounds(x, y) ? (state.featureAt(x, y)?.kind ?? null) : null),
      idAt: (x, y) => here(x, y)?.id ?? (state.inBounds(x, y) ? (state.featureAt(x, y)?.id ?? null) : null),
      waterAt: (x, y) => state.waterAt(x, y),
      damGroupAt: (x, y) => here(x, y)?.damGroup,
    };
    for (const feature of ghost.features) {
      for (const { sprite, depth } of this.deps.makeParts(feature, around, ghost.artOrigin)) {
        sprite.tint = tint;
        sprite.alpha = GHOST_ALPHA;
        sprite.zIndex = depth;
        this.ghostSprites.addChild(sprite);
      }
    }
  }

  private clearGhostSprites(): void {
    for (const child of this.ghostSprites.removeChildren()) child.destroy();
  }
}

/** The top-left tile of a set of tiles. */
function originOf(tiles: readonly TilePoint[]): TilePoint {
  let x = Number.POSITIVE_INFINITY;
  let y = Number.POSITIVE_INFINITY;
  for (const tile of tiles) {
    x = Math.min(x, tile.x);
    y = Math.min(y, tile.y);
  }
  return Number.isFinite(x) ? { x, y } : { x: 0, y: 0 };
}

/**
 * A wash over tiles and an outline around the whole set: a dark outer line and a coloured inner
 * band on every edge that has no neighbour in the set, as the drop marker does for one tile. Drawn
 * as filled rectangles so every edge lands on whole art pixels.
 */
function drawTiles(g: Graphics, tiles: readonly TilePoint[], colour: string, edge: string, washAlpha: number): void {
  const set = new Set(tiles.map((t) => `${t.x},${t.y}`));
  const has = (x: number, y: number): boolean => set.has(`${x},${y}`);
  for (const { x, y } of tiles) g.rect(x * TILE_PX, y * TILE_PX, TILE_PX, TILE_PX);
  g.fill({ color: colour, alpha: washAlpha });
  const band = (inset: number, width: number, color: string): void => {
    for (const { x, y } of tiles) {
      const left = x * TILE_PX;
      const top = y * TILE_PX;
      if (!has(x, y - 1)) g.rect(left + (has(x - 1, y) ? 0 : inset), top + inset, TILE_PX - (has(x - 1, y) ? 0 : inset) - (has(x + 1, y) ? 0 : inset), width);
      if (!has(x, y + 1)) g.rect(left + (has(x - 1, y) ? 0 : inset), top + TILE_PX - inset - width, TILE_PX - (has(x - 1, y) ? 0 : inset) - (has(x + 1, y) ? 0 : inset), width);
      if (!has(x - 1, y)) g.rect(left + inset, top + (has(x, y - 1) ? 0 : inset), width, TILE_PX - (has(x, y - 1) ? 0 : inset) - (has(x, y + 1) ? 0 : inset));
      if (!has(x + 1, y)) g.rect(left + TILE_PX - inset - width, top + (has(x, y - 1) ? 0 : inset), width, TILE_PX - (has(x, y - 1) ? 0 : inset) - (has(x, y + 1) ? 0 : inset));
    }
    g.fill({ color });
  };
  band(0, 1, edge);
  band(1, 2, colour);
}
