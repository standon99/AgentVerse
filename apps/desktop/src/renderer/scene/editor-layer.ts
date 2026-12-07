import { Container, Graphics, type Sprite } from 'pixi.js';
import type { TilePoint, WorldFeature } from '@agentverse/protocol';
import type { Surroundings } from '../art/feature-parts.js';
import type { Ghost, GhostState, Highlight } from '../editor/ghost.js';
import { outlineTone, outlineWorldWidth } from '../editor/outline.js';
import { POP_MS, POP_STEPS, steppedProgress } from '../editor/stepped.js';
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
/** The wash over the footprint, inside the outline. The art itself is not tinted. */
const WASH_ALPHA = 0.3;
/** How dark the shadow under a carried feature is. */
const SHADOW_ALPHA = 0.35;

interface Palette {
  readonly wash: Readonly<Record<'green' | 'red', string>>;
  readonly edge: string;
  readonly shadow: string;
}

/** The theme's colours for the editor's marks, read once: nothing here is a literal colour. */
function readPalette(): Palette {
  const style = getComputedStyle(document.documentElement);
  const get = (name: string): string => style.getPropertyValue(name).trim();
  return {
    // Green when the piece may go there (including advice-only caution); red when refused.
    wash: { green: get('--c-accent-hi'), red: get('--c-danger-hi') },
    edge: get('--c-ink'),
    shadow: get('--c-ink'),
  };
}

function washColour(palette: Palette, state: GhostState): string {
  return palette.wash[outlineTone(state)];
}

/**
 * What the map editor draws over the village: the translucent ghost of what is about to be placed
 * or moved (real sprites at their normal colours, with a green or red outline round each tile of
 * the footprint), the eraser's highlight, and the shadow under a carried feature. The ghost sits
 * on the pointer's tile in the same frame; only its outline colour may catch up a moment later.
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
  private ghostShownAt = 0;
  private highlightKey: string | undefined;
  private highlightShownAt = 0;
  private shadowKey: string | undefined;
  private animating = false;
  private zoom = 1;

  constructor(private readonly deps: EditorLayerDeps) {
    this.palette = readPalette();
    this.ghostWash.addChild(this.ghostOutline);
    this.ground.addChild(this.liftShadow, this.highlightOutline);
    // The wash and outline sit over the ghost picture: under it a building would hide its own footprint.
    this.above.addChild(this.ghostSprites, this.ghostWash);
    this.ghostWash.visible = false;
    this.ghostSprites.visible = false;
  }

  /** Whether something is still moving, so the loop must keep drawing at full rate. */
  get isAnimating(): boolean {
    return this.animating;
  }

  /**
   * Shows `ghost` (undefined hides it). The ghost is placed on its tiles in this frame; a change
   * of shape rebuilds the sprites, a change of colour only redraws the outline.
   */
  setGhost(ghost: Ghost | undefined, nowMs: number, instant: boolean, zoom = 1): void {
    this.zoom = zoom;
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
      this.ghostKey = ghost.key;
      this.rebuildGhost(ghost);
      this.ghostOrigin = originOf(ghost.tiles);
      if (appearing) this.ghostShownAt = nowMs;
      this.ghostWash.visible = true;
      this.ghostSprites.visible = true;
    }
    this.positionGhost(nowMs, instant);
  }

  /** Marks the tiles of what the eraser is over; undefined hides it. */
  setHighlight(highlight: Highlight | undefined, nowMs: number, zoom = 1): void {
    this.zoom = zoom;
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
      drawTileBoxes(this.highlightOutline, highlight.tiles, this.palette.wash.red, this.palette.edge, WASH_ALPHA + 0.1, outlineWorldWidth(this.zoom));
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
  update(nowMs: number, instant: boolean, zoom = 1): void {
    this.zoom = zoom;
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
    // The ghost sits on its tiles with no glide: position matches the pointer tile in this frame.
    this.ghostWash.position.set(0, 0);
    this.ghostSprites.position.set(0, 0);
    const pop = instant ? 1 : steppedProgress(nowMs - this.ghostShownAt, POP_MS, POP_STEPS);
    this.ghostWash.alpha = pop;
    this.ghostSprites.alpha = pop;
    this.animating = this.animating || pop < 1;
  }

  private rebuildGhost(ghost: Ghost): void {
    this.clearGhostSprites();
    this.ghostOutline.clear();
    const width = outlineWorldWidth(this.zoom);
    if (ghost.tileStates && ghost.tileStates.length === ghost.tiles.length) {
      drawPerTile(this.ghostOutline, ghost.tiles, ghost.tileStates, this.palette, width);
    } else {
      drawConnected(this.ghostOutline, ghost.tiles, washColour(this.palette, ghost.state), this.palette.edge, width);
    }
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
        // The art keeps its ordinary colours; only the outline says allowed or refused.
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

/** A light wash and a coloured outline on every tile of a stroke or rectangle, each in its own colour. */
function drawPerTile(g: Graphics, tiles: readonly TilePoint[], states: readonly GhostState[], palette: Palette, width: number): void {
  for (let i = 0; i < tiles.length; i++) {
    const tile = tiles[i]!;
    const colour = washColour(palette, states[i] ?? 'allowed');
    drawTileBoxes(g, [tile], colour, palette.edge, WASH_ALPHA, width);
  }
}

/**
 * A wash over tiles and an outline around the whole footprint: a dark outer line and a coloured
 * inner band on every edge that has no neighbour in the set. Drawn as filled rectangles so every
 * edge lands on whole art pixels. Outline thickness is `width` world pixels (2 screen pixels).
 */
function drawConnected(g: Graphics, tiles: readonly TilePoint[], colour: string, edge: string, width: number): void {
  drawTileBoxes(g, tiles, colour, edge, WASH_ALPHA, width);
}

function drawTileBoxes(g: Graphics, tiles: readonly TilePoint[], colour: string, edge: string, washAlpha: number, width: number): void {
  const set = new Set(tiles.map((t) => `${t.x},${t.y}`));
  const has = (x: number, y: number): boolean => set.has(`${x},${y}`);
  for (const { x, y } of tiles) g.rect(x * TILE_PX, y * TILE_PX, TILE_PX, TILE_PX);
  g.fill({ color: colour, alpha: washAlpha });
  const band = (inset: number, bandWidth: number, color: string): void => {
    for (const { x, y } of tiles) {
      const left = x * TILE_PX;
      const top = y * TILE_PX;
      if (!has(x, y - 1)) g.rect(left + (has(x - 1, y) ? 0 : inset), top + inset, TILE_PX - (has(x - 1, y) ? 0 : inset) - (has(x + 1, y) ? 0 : inset), bandWidth);
      if (!has(x, y + 1)) g.rect(left + (has(x - 1, y) ? 0 : inset), top + TILE_PX - inset - bandWidth, TILE_PX - (has(x - 1, y) ? 0 : inset) - (has(x + 1, y) ? 0 : inset), bandWidth);
      if (!has(x - 1, y)) g.rect(left + inset, top + (has(x, y - 1) ? 0 : inset), bandWidth, TILE_PX - (has(x, y - 1) ? 0 : inset) - (has(x, y + 1) ? 0 : inset));
      if (!has(x + 1, y)) g.rect(left + TILE_PX - inset - bandWidth, top + (has(x, y - 1) ? 0 : inset), bandWidth, TILE_PX - (has(x, y - 1) ? 0 : inset) - (has(x, y + 1) ? 0 : inset));
    }
    g.fill({ color });
  };
  // A thin dark edge, then the coloured band inside it.
  const dark = Math.max(width / 4, 0.25);
  band(0, dark, edge);
  band(dark, width - dark, colour);
}
