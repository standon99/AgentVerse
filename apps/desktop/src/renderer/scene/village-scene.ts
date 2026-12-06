// Must come before any renderer is created: the strict CSP forbids eval, which PixiJS
// otherwise uses to generate shader upload code.
import 'pixi.js/unsafe-eval';
import { Application, Container, Graphics, Rectangle, Sprite, Texture, TextureSource } from 'pixi.js';
import type { TilePoint, VillagerId, WorldFeature } from '@agent-village/protocol';
import { castsTreeShadow, featureArt } from '../art/feature-art.js';
import { CONTEXTUAL_KINDS, featureParts, type Surroundings } from '../art/feature-parts.js';
import type { FrameRef } from '../art/look-composer.js';
import type { SpriteDefinition } from '../art/manifest.js';
import type { VillageArt } from '../art/village-art.js';
import type { AtlasFrame } from '../art/world-sprites.js';
import type { Camera } from '../game/camera.js';
import type { WorldState } from '../game/world-state.js';
import { TILE_PX, tileCentre, type Vec2 } from '../game/world-geometry.js';
import { MARKER_OLD, MARKER_SLEEP } from './markers.js';
import { TerrainLayer } from './terrain-layer.js';

/** How a villager is drawn this frame. */
export interface VillagerDrawing {
  /** Feet, in world pixels. */
  readonly feet: Vec2;
  readonly frame: FrameRef | undefined;
  readonly sleeping: boolean;
  readonly old: boolean;
  /** Pixels the body is raised off the ground (while carried). */
  readonly lift?: number;
  /** A separate ground shadow, drawn unlifted at the feet; set while carried. */
  readonly shadow?: FrameRef | undefined;
  /** Drawn in front of everything (while carried). */
  readonly onTop?: boolean;
}

/** Where a carried villager would land, outlined on the ground. */
export interface DropMarker {
  readonly tile: TilePoint;
  readonly valid: boolean;
}

/** Above any depth a world sprite can have, so a carried villager is drawn in front. */
const ON_TOP_DEPTH = 1_000_000;

/** One sprite of a placed feature, with what a hit test needs. */
interface PlacedPart {
  readonly sprite: Sprite;
  readonly frame: AtlasFrame;
  /** Only depth-sorted parts can be clicked: a bridge's deck lies under the villagers and the water. */
  readonly clickable: boolean;
}

interface PlacedFeature {
  readonly feature: WorldFeature;
  readonly parts: readonly PlacedPart[];
  readonly shadows: readonly Sprite[];
}

interface VillagerSprites {
  readonly body: Sprite;
  readonly shadow: Sprite;
  shadowFrame: FrameRef | undefined;
  readonly sleep: Sprite;
  readonly old: Sprite;
  frame: FrameRef | undefined;
}

/** The effect played on springs and where a villager fishes. */
const RIPPLE = 'water_ripple';

/** Effect frames advance this often. */
const EFFECT_FRAME_MS = 180;

/**
 * The PixiJS side of the village. Layers, bottom to top: terrain chunks; water effects; tree
 * shadows; one depth-sorted layer holding every feature and villager (sorted by where each
 * touches the ground); and status markers. Static things are created once and changed only when
 * the world changes; per frame only villagers and a few effect sprites are touched. It has no
 * timing or input of its own: the render loop and the app decide those.
 */
export class VillageScene {
  private readonly world = new Container();
  private readonly effects = new Container();
  /** Bridge decks: with the ground, so villagers walk over them. */
  private readonly decks = new Container();
  private readonly shadows = new Container();
  private readonly sorted = new Container({ sortableChildren: true });
  private readonly markers = new Container();
  /** The drop outline, on the ground under everything that stands. */
  private readonly dropOutline = new Graphics();
  private dropShown: string | undefined;
  private cursor = '';
  private readonly terrain: TerrainLayer;
  private readonly atlas: TextureSource;
  private readonly atlasTextures = new Map<AtlasFrame, Texture>();
  private readonly frameTextures = new WeakMap<FrameRef, Texture>();
  private readonly canvasSources = new WeakMap<HTMLCanvasElement, TextureSource>();
  private readonly placed = new Map<string, PlacedFeature>();
  private readonly springs = new Map<string, Sprite>();
  private readonly ripples: Sprite[] = [];
  private readonly villagers = new Map<VillagerId, VillagerSprites>();
  private readonly unsubscribe: () => void;

  private constructor(
    private readonly app: Application,
    private readonly host: HTMLElement,
    private readonly art: VillageArt,
    private readonly state: WorldState,
  ) {
    this.terrain = new TerrainLayer(art.painter, art.terrainSheets, art.decals);
    this.atlas = TextureSource.from(art.sprites.canvas);
    this.atlas.scaleMode = 'nearest';
    this.world.addChild(this.terrain.container, this.effects, this.decks, this.dropOutline, this.shadows, this.sorted, this.markers);
    app.stage.addChild(this.world);
    this.unsubscribe = state.subscribe({
      reset: () => this.rebuild(),
      tiles: (changed) => {
        this.terrain.update(changed);
        // A bridge's ends and orientation follow the water around it.
        for (const tile of changed) this.refreshAround(tile.x, tile.y);
      },
      feature: (_x, _y, before, after) => this.changeFeature(before, after),
    });
    this.rebuild();
  }

  static async create(host: HTMLElement, art: VillageArt, state: WorldState): Promise<VillageScene> {
    // Pixel art must never be smoothed.
    TextureSource.defaultOptions.scaleMode = 'nearest';
    const app = new Application();
    await app.init({
      resizeTo: host,
      // The render loop drives frames; PixiJS's own ticker stays stopped.
      autoStart: false,
      antialias: false,
      roundPixels: true,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
      background: getComputedStyle(document.documentElement).getPropertyValue('--c-world').trim() || undefined,
      // Input reaches the game through PointerSource only, so PixiJS's own event system,
      // accessibility overlay and filters are not loaded at all.
      skipExtensionImports: true,
    });
    app.canvas.classList.add('village-canvas');
    host.append(app.canvas);
    return new VillageScene(app, host, art, state);
  }

  get viewportSize(): { width: number; height: number } {
    return { width: this.host.clientWidth, height: this.host.clientHeight };
  }

  /** The world's size in pixels, for keeping the camera over it. */
  get worldPixels(): { width: number; height: number } {
    return { width: this.state.width * TILE_PX, height: this.state.height * TILE_PX };
  }

  /** Adds and removes villager sprites so there is exactly one set per id. */
  syncVillagers(ids: readonly VillagerId[]): void {
    const wanted = new Set(ids);
    for (const [id, sprites] of this.villagers) {
      if (!wanted.has(id)) {
        sprites.body.destroy();
        sprites.shadow.destroy();
        sprites.sleep.destroy();
        sprites.old.destroy();
        this.villagers.delete(id);
      }
    }
    for (const id of ids) {
      if (this.villagers.has(id)) continue;
      const body = new Sprite();
      body.visible = false;
      const shadow = new Sprite();
      shadow.visible = false;
      this.shadows.addChild(shadow);
      const sleep = this.atlasSprite(MARKER_SLEEP);
      const old = this.atlasSprite(MARKER_OLD);
      sleep.anchor.set(0.5, 1);
      old.anchor.set(0.5, 1);
      this.sorted.addChild(body);
      this.markers.addChild(sleep, old);
      this.villagers.set(id, { body, shadow, shadowFrame: undefined, sleep, old, frame: undefined });
    }
  }

  drawVillager(id: VillagerId, drawing: VillagerDrawing, nowMs: number): void {
    const sprites = this.villagers.get(id);
    if (!sprites) return;
    const { body } = sprites;
    const x = Math.round(drawing.feet.x);
    const y = Math.round(drawing.feet.y);
    if (drawing.frame && drawing.frame !== sprites.frame) {
      sprites.frame = drawing.frame;
      body.texture = this.frameTexture(drawing.frame);
      body.anchor.set(drawing.frame.footX / drawing.frame.size, drawing.frame.footY / drawing.frame.size);
    }
    body.visible = drawing.frame !== undefined;
    const lift = drawing.lift ?? 0;
    body.position.set(x, y - lift);
    const depth = drawing.onTop ? ON_TOP_DEPTH : y;
    if (body.zIndex !== depth) body.zIndex = depth;
    const shadow = sprites.shadow;
    if (drawing.shadow && drawing.shadow !== sprites.shadowFrame) {
      sprites.shadowFrame = drawing.shadow;
      shadow.texture = this.frameTexture(drawing.shadow);
      shadow.anchor.set(drawing.shadow.footX / drawing.shadow.size, drawing.shadow.footY / drawing.shadow.size);
    }
    shadow.visible = drawing.shadow !== undefined;
    shadow.position.set(x, y);
    // The "z" drifts up a pixel now and then; the clock sits beside it.
    sprites.sleep.visible = drawing.sleeping;
    sprites.sleep.position.set(x + 6, y - lift - 50 - (Math.floor(nowMs / 900) % 2));
    sprites.old.visible = drawing.old;
    sprites.old.position.set(x - 8, y - lift - 48);
  }

  /** Outlines the tile a carried villager would land on, in the theme's go or stop colour; undefined hides it. */
  showDropMarker(marker: DropMarker | undefined): void {
    const key = marker ? `${marker.tile.x},${marker.tile.y},${marker.valid}` : undefined;
    if (key === this.dropShown) return;
    this.dropShown = key;
    this.dropOutline.clear();
    if (!marker) return;
    const style = getComputedStyle(document.documentElement);
    const colour = style.getPropertyValue(marker.valid ? '--c-accent-hi' : '--c-danger-hi').trim();
    const edge = style.getPropertyValue('--c-ink').trim();
    const x = marker.tile.x * TILE_PX;
    const y = marker.tile.y * TILE_PX;
    // A dark outer line and a coloured inner band, like the UI's pixel frames. Filled rectangles
    // rather than strokes, so every edge lands on whole art pixels.
    const frame = (inset: number, width: number, color: string): void => {
      const size = TILE_PX - inset * 2;
      this.dropOutline.rect(x + inset, y + inset, size, width).rect(x + inset, y + inset + size - width, size, width);
      this.dropOutline.rect(x + inset, y + inset, width, size).rect(x + inset + size - width, y + inset, width, size);
      this.dropOutline.fill({ color });
    };
    frame(0, 1, edge);
    frame(1, 2, colour);
    this.dropOutline.rect(x + 3, y + 3, TILE_PX - 6, TILE_PX - 6).fill({ color: colour, alpha: 0.2 });
  }

  /** The mouse cursor over the village: grab over a villager, grabbing while carrying one. */
  setCursor(cursor: '' | 'grab' | 'grabbing'): void {
    if (cursor === this.cursor) return;
    this.cursor = cursor;
    this.host.style.cursor = cursor;
  }

  /** Ripples where villagers are fishing; springs ripple on their own. */
  drawEffects(nowMs: number, fishing: readonly TilePoint[]): void {
    const frames = this.art.sprites.effect(RIPPLE);
    if (frames.length === 0) return;
    const index = Math.floor(nowMs / EFFECT_FRAME_MS) % frames.length;
    const texture = this.atlasTexture(frames[index] as AtlasFrame);
    for (const spring of this.springs.values()) spring.texture = texture;
    while (this.ripples.length < fishing.length) {
      const ripple = new Sprite(texture);
      this.effects.addChild(ripple);
      this.ripples.push(ripple);
    }
    for (let i = 0; i < this.ripples.length; i++) {
      const ripple = this.ripples[i] as Sprite;
      const at = fishing[i];
      ripple.visible = at !== undefined;
      if (at) {
        ripple.texture = texture;
        this.centreEffect(ripple, RIPPLE, frames[0] as AtlasFrame, tileCentre(at.x, at.y));
      }
    }
  }

  /**
   * The feature drawn under a world pixel, front-most first, ignoring transparent pixels: a tree's
   * canopy counts, the air beside it does not.
   */
  featureAt(point: Vec2): WorldFeature | undefined {
    let best: { feature: WorldFeature; depth: number } | undefined;
    for (const placed of this.placed.values()) {
      for (const { sprite, frame, clickable } of placed.parts) {
        if (!clickable || (best && sprite.zIndex <= best.depth)) continue;
        const left = sprite.x - sprite.anchor.x * frame.w;
        const top = sprite.y - sprite.anchor.y * frame.h;
        if (point.x < left || point.y < top || point.x >= left + frame.w || point.y >= top + frame.h) continue;
        if (this.art.sprites.opaqueAt(frame, point.x - left, point.y - top)) best = { feature: placed.feature, depth: sprite.zIndex };
      }
    }
    return best?.feature;
  }

  applyCamera(camera: Camera): void {
    this.world.scale.set(camera.zoom);
    this.world.position.set(camera.offset.x, camera.offset.y);
  }

  render(): void {
    this.app.render();
  }

  destroy(): void {
    this.unsubscribe();
    this.terrain.destroy();
    this.app.destroy(true, { children: true, texture: true, textureSource: true });
  }

  private rebuild(): void {
    const state = this.state;
    this.terrain.build({ width: state.width, height: state.height, ground: (x, y) => state.groundAt(x, y), depth: (x, y) => state.waterAt(x, y) });
    for (const id of [...this.placed.keys()]) this.removeFeature(id);
    for (const spring of this.springs.values()) spring.destroy();
    this.springs.clear();
    for (const feature of state.features()) this.addFeature(feature);
  }

  /** The feature at a tile changed (or moved, or grew): redraw it and whatever looks at it. */
  private changeFeature(before: WorldFeature | undefined, after: WorldFeature | undefined): void {
    if (before) this.removeFeature(before.id);
    if (after) this.addFeature(after);
    for (const feature of [before, after]) {
      if (!feature) continue;
      const w = feature.w ?? 1;
      const h = feature.h ?? 1;
      // Walls, gates, fences and construction pieces choose their picture by their neighbours: the
      // ring of tiles around the footprint is redrawn.
      for (let dy = -1; dy <= h; dy++) {
        for (let dx = -1; dx <= w; dx++) {
          if ((dx >= 0 && dx < w) === (dy >= 0 && dy < h)) continue;
          this.refreshAt(feature.x + dx, feature.y + dy);
        }
      }
    }
  }

  /** Redraws the feature on a tile and on its four neighbours if their picture depends on the surroundings. */
  private refreshAround(x: number, y: number): void {
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) this.refreshAt(x + dx, y + dy);
  }

  private refreshAt(x: number, y: number): void {
    const feature = this.state.inBounds(x, y) ? this.state.featureAt(x, y) : undefined;
    if (!feature || !CONTEXTUAL_KINDS.has(feature.kind)) return;
    this.removeFeature(feature.id);
    this.addFeature(feature);
  }

  private removeFeature(id: string): void {
    const old = this.placed.get(id);
    if (old) {
      for (const part of old.parts) part.sprite.destroy();
      for (const shadow of old.shadows) shadow.destroy();
      this.placed.delete(id);
    }
    this.springs.get(id)?.destroy();
    this.springs.delete(id);
  }

  private surroundings(): Surroundings {
    const state = this.state;
    return {
      kindAt: (x, y) => (state.inBounds(x, y) ? (state.featureAt(x, y)?.kind ?? null) : null),
      idAt: (x, y) => (state.inBounds(x, y) ? (state.featureAt(x, y)?.id ?? null) : null),
      waterAt: (x, y) => state.waterAt(x, y),
    };
  }

  private addFeature(feature: WorldFeature): void {
    const { x, y } = feature;
    const art = featureArt(this.art.manifest, this.art.theme, feature.kind, x, y);
    if (art.type === 'effect') {
      const first = this.art.sprites.effect(art.effect)[0];
      if (first) {
        const ripple = new Sprite(this.atlasTexture(first));
        this.centreEffect(ripple, art.effect, first, tileCentre(x, y));
        this.effects.addChild(ripple);
        this.springs.set(feature.id, ripple);
      }
      return;
    }
    const parts: PlacedPart[] = [];
    const shadows: Sprite[] = [];
    for (const plan of featureParts(this.art.manifest, this.art.theme, feature, this.surroundings())) {
      const frame = this.art.sprites.frame(plan.id);
      if (!frame) continue;
      const sprite = this.placeSprite(frame, plan.definition, plan.tileX, plan.tileY);
      if (plan.layer === 'deck') {
        this.decks.addChild(sprite);
      } else {
        sprite.zIndex = plan.groundLevel ? plan.tileY * TILE_PX : spriteDepth(plan.definition, frame, plan.tileY);
        this.sorted.addChild(sprite);
        const shadowId = this.art.theme.treeShadow;
        const shadowFrame = shadowId ? this.art.sprites.frame(shadowId) : undefined;
        const shadowDef = shadowId ? this.art.manifest.features[shadowId] : undefined;
        if (castsTreeShadow(plan.definition) && shadowFrame && shadowDef) {
          const shadow = this.placeSprite(shadowFrame, shadowDef, plan.tileX, plan.tileY);
          this.shadows.addChild(shadow);
          shadows.push(shadow);
        }
      }
      parts.push({ sprite, frame, clickable: plan.layer === 'sorted' });
    }
    this.placed.set(feature.id, { feature, parts, shadows });
  }

  /**
   * Pins the middle of an effect's painted pixels (not the middle of its frame: the ripple's ring
   * sits low in a frame twice a tile wide) on a point, so it lies on its water, not beside it.
   */
  private centreEffect(sprite: Sprite, effect: string, frame: AtlasFrame, at: Vec2): void {
    const centre = this.art.sprites.effectCentre(effect) ?? { x: frame.w / 2, y: frame.h / 2 };
    sprite.anchor.set(centre.x / frame.w, centre.y / frame.h);
    sprite.position.set(at.x, at.y);
  }

  /** A sprite whose anchor pixel sits on the bottom centre of its tile (assets/README.md). */
  private placeSprite(frame: AtlasFrame, definition: SpriteDefinition, x: number, y: number): Sprite {
    const sprite = new Sprite(this.atlasTexture(frame));
    const [ax, ay] = definition.anchor ?? [frame.w / 2, frame.h];
    sprite.anchor.set(ax / frame.w, ay / frame.h);
    sprite.position.set(x * TILE_PX + TILE_PX / 2, y * TILE_PX + TILE_PX);
    return sprite;
  }

  private atlasSprite(name: string): Sprite {
    const frame = this.art.sprites.frame(name);
    return new Sprite(frame ? this.atlasTexture(frame) : Texture.EMPTY);
  }

  private atlasTexture(frame: AtlasFrame): Texture {
    let texture = this.atlasTextures.get(frame);
    if (!texture) {
      texture = new Texture({ source: this.atlas, frame: new Rectangle(frame.x, frame.y, frame.w, frame.h) });
      this.atlasTextures.set(frame, texture);
    }
    return texture;
  }

  private frameTexture(frame: FrameRef): Texture {
    let texture = this.frameTextures.get(frame);
    if (!texture) {
      let source = this.canvasSources.get(frame.canvas);
      if (!source) {
        source = TextureSource.from(frame.canvas);
        source.scaleMode = 'nearest';
        this.canvasSources.set(frame.canvas, source);
      }
      texture = new Texture({ source, frame: new Rectangle(frame.x, frame.y, frame.size, frame.size) });
      this.frameTextures.set(frame, texture);
    }
    return texture;
  }
}

/** Depth of a sprite: where it meets the ground (`top + sortY`, per the manifest). */
function spriteDepth(definition: SpriteDefinition, frame: AtlasFrame, tileY: number): number {
  const ay = definition.anchor?.[1] ?? frame.h;
  const top = tileY * TILE_PX + TILE_PX - ay;
  return top + (definition.sortY ?? ay);
}
