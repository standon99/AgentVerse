// Must come before any renderer is created: the strict CSP forbids eval, which PixiJS
// otherwise uses to generate shader upload code.
import 'pixi.js/unsafe-eval';
import { Application, Container, Graphics, Rectangle, RenderTexture, Sprite, Texture, TextureSource } from 'pixi.js';
import type { DayPhaseName, WeatherName } from '@agentverse/protocol';
import type { TilePoint, VillagerId, WorldFeature } from '@agentverse/protocol';
import { campfireLit, fireFrame, fireGlow } from '../game/fire-display.js';
import { animationFrame, animationPhase } from '../art/building-animations.js';
import { featureArt, treeShadowId } from '../art/feature-art.js';
import { CONTEXTUAL_KINDS, featureParts, seatFallbackParts, type Surroundings } from '../art/feature-parts.js';
import type { FrameRef } from '../art/look-composer.js';
import type { SpriteDefinition } from '../art/manifest.js';
import type { VillageArt } from '../art/village-art.js';
import type { AtlasFrame } from '../art/world-sprites.js';
import { MIN_ZOOM, type Camera } from '../game/camera.js';
import type { WorldState } from '../game/world-state.js';
import { TILE_PX, VILLAGER_BODY, tileCentre, type Vec2 } from '../game/world-geometry.js';
import { BUTTERFLY_COLOURS } from '../game/butterfly-placement.js';
import { ButterflyLayer } from './butterfly-layer.js';
import { EditorLayer } from './editor-layer.js';
import type { Ambience } from '../game/performance.js';
import { Ghosts } from './ghosts.js';
import { LampLights } from './lamp-lights.js';
import { MARKER_OLD, MARKER_SLEEP, MARKER_TARGET } from './markers.js';
import { SearchMarkers } from './search-markers.js';
import { TallTrees } from './tall-trees.js';
import { TerrainLayer } from './terrain-layer.js';
import { WaterShimmer } from './water-shimmer.js';
import { drawWeatherArt } from './weather-art.js';
import { WeatherLayer, type SkyView } from './weather-layer.js';

/** How a villager is drawn this frame. */
export interface VillagerDrawing {
  /** Feet, in world pixels. */
  readonly feet: Vec2;
  readonly sortKey?: number;
  readonly frame: FrameRef | undefined;
  readonly bag?: Vec2 & { readonly row: number; readonly level: number };
  readonly cart?: Vec2 & { readonly flip: boolean; readonly frame: number };
  readonly sleeping: boolean;
  readonly old: boolean;
  /** Pixels the body is raised off the ground (while carried). */
  readonly lift?: number;
  /** A separate ground shadow, drawn unlifted at the feet; set while carried. */
  readonly shadow?: FrameRef | undefined;
  /** Drawn in front of everything (while carried). */
  readonly onTop?: boolean;
}

/** One picture of an animal: a rectangle of its variant's sheet in the atlas. */
export interface AnimalPicture {
  readonly sheet: AtlasFrame;
  readonly sx: number;
  readonly sy: number;
  readonly w: number;
  readonly h: number;
}

/** How an animal is drawn this frame. */
export interface AnimalDrawing {
  /** Top-left of the picture in world pixels (from `animalPlacement`). */
  readonly left: number;
  readonly top: number;
  /** Where its ground point sorts among villagers and features. */
  readonly sortKey: number;
  readonly picture: AnimalPicture | undefined;
  /** Drawn under it, unsorted; undefined for none (a swimming duck). */
  readonly shadow: AnimalPicture | undefined;
  /** Pixels the body is raised off the ground (while carried); the shadow stays down. */
  readonly lift?: number;
  readonly onTop?: boolean;
}

interface AnimalSprites {
  readonly body: Sprite;
  readonly shadow: Sprite;
  picture: AnimalPicture | undefined;
  shadowPicture: AnimalPicture | undefined;
}

/** A sprite that plays through the frames of a strip (the fountain). */
interface AnimatedProp {
  readonly sprite: Sprite;
  readonly textures: readonly Texture[];
  readonly frameMs: number;
  readonly phase?: number;
  readonly fire?: 'campfire_flame' | 'campfire_smoke' | 'forge_fire';
  shown: number;
}

/** Where a carried villager would land, outlined on the ground. */
export interface DropMarker {
  readonly tile: TilePoint;
  readonly valid: boolean;
}

/** Above any depth a world sprite can have, so a carried villager is drawn in front. */
const ON_TOP_DEPTH = 1_000_000;

/** Where a sprite sits when nothing is lifting it. */
interface Base {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** One sprite of a placed feature, with what a hit test needs. */
interface PlacedPart {
  readonly sprite: Sprite;
  readonly frame: AtlasFrame;
  /** Only depth-sorted parts can be clicked: a bridge's deck lies under the villagers and the water. */
  readonly clickable: boolean;
  readonly hitOverlays?: readonly Sprite[];
  readonly base: Base;
}

/** Something drawn in code for a feature with no art (a custom kind that has none yet). */
interface PlacedExtra {
  readonly node: Graphics;
  readonly base: Base;
}

interface PlacedFeature {
  readonly feature: WorldFeature;
  readonly parts: readonly PlacedPart[];
  readonly shadows: readonly { readonly sprite: Sprite; readonly base: Base }[];
  readonly extras: readonly PlacedExtra[];
}

/** A feature raised off the map by the user's hand, shifted by (dx, dy) world pixels and lifted by `height`. */
export interface Lift {
  readonly featureId: string;
  /** Where the feature stands, to tell a rebuilt one in the same place from one that moved. */
  readonly originX: number;
  readonly originY: number;
  readonly dx: number;
  readonly dy: number;
  readonly height: number;
}

/** A sprite made for a feature part, before it is added to any layer. */
interface MadePart {
  readonly sprite: Sprite;
  readonly frame: AtlasFrame;
  readonly definition: SpriteDefinition;
  readonly layer: 'deck' | 'sorted';
  readonly depth: number;
  readonly clickable: boolean;
  readonly tileX: number;
  readonly tileY: number;
  readonly artId: string;
}

interface VillagerSprites {
  bag?: Sprite;
  cart?: Sprite;
  readonly body: Sprite;
  readonly shadow: Sprite;
  shadowFrame: FrameRef | undefined;
  readonly sleep: Sprite;
  readonly old: Sprite;
  frame: FrameRef | undefined;
}

/** The effect played on springs and where a villager fishes. */
const RIPPLE = 'water_ripple';

/** How high above a lamp post's foot its light sits, in world pixels. */
const LAMP_LIGHT_HEIGHT = 68;
/** The most a render texture is made across, in device pixels. */
const MAX_TEXTURE_PX = 8192;
/** Zoom this close to a whole number counts as whole: the world is then drawn straight to the screen. */
const WHOLE_EPSILON = 1e-6;

/**
 * The resolution to draw the canvas at. At a whole zoom on a screen with whole device pixels per
 * CSS pixel (a Retina screen is 2), with the camera on whole CSS pixels, every art pixel covers
 * whole CSS pixels, so drawing one canvas pixel per CSS pixel and letting the page scale it up
 * (`image-rendering: pixelated`) gives exactly the same picture with a back buffer a quarter of
 * the size, which is most of the graphics memory a Retina screen adds. Anywhere else (a zoom in
 * between, a screen at 125 % or 150 %) it is drawn at the screen's own resolution, as before.
 */
export function drawingResolution(zoom: number, originX: number, originY: number, devicePixelRatio: number): number {
  const exact = Math.abs(zoom - Math.round(zoom)) < WHOLE_EPSILON && Number.isInteger(originX) && Number.isInteger(originY);
  return exact && Number.isInteger(devicePixelRatio) ? 1 : devicePixelRatio;
}

/** Effect frames advance this often. */
const EFFECT_FRAME_MS = 180;

/**
 * The PixiJS side of the village. Layers, bottom to top: terrain chunks; water effects; tree
 * shadows; one depth-sorted layer holding every feature and villager (sorted by where each
 * touches the ground); and status markers. Static things are created once and changed only when
 * the world changes; per frame only villagers and a few effect sprites are touched. It has no
 * timing or input of its own: the render loop and the app decide those.
 *
 * Over the world, in screen space: the sky's tint, lamp glows, then fog, rain and lightning.
 * At a whole zoom the world is drawn straight to the screen. At a fractional zoom it is drawn
 * with nearest sampling into a render texture at the next whole scale up and that texture is shown
 * scaled down with linear sampling, so art pixels stay even and do not shimmer when panning.
 */
export class VillageScene {
  /** Not on the stage: it is rendered by `render`, to the screen or to the render texture. */
  private readonly world = new Container();
  private readonly weather: WeatherLayer;
  private readonly lamps: LampLights;
  private readonly fires: LampLights;
  private readonly sky: SkyView;
  /** Where the camera has the world's origin, and its zoom, for putting weather on the map. */
  private camX = 0;
  private camY = 0;
  private camZoom = 1;
  private readonly textureSprite = new Sprite();
  private texture: RenderTexture | undefined;
  private textureWidth = 0;
  private textureHeight = 0;
  private drawnViaTexture = false;
  private readonly background: string | undefined;
  private readonly effects = new Container();
  private readonly waterShimmer: WaterShimmer;
  /** Bridge decks: with the ground, so villagers walk over them. */
  private readonly decks = new Container();
  private readonly crops = new Container({ sortableChildren: true });
  private readonly butterflies: ButterflyLayer;
  private readonly shadows = new Container();
  private readonly sorted = new Container({ sortableChildren: true });
  private readonly markers = new Container();
  /** The drop outline, on the ground under everything that stands. */
  private readonly dropOutline = new Graphics();
  private dropShown: string | undefined;
  /** The ring on the ground under the villager a carried one is held over; hidden otherwise. */
  private readonly targetRing: Sprite;
  private cursor = '';
  private lift: Lift | undefined;
  private placeholderColours: { readonly face: string; readonly light: string; readonly dark: string; readonly edge: string } | undefined;
  /** What the map editor draws over the village. */
  readonly editor: EditorLayer;
  /** Subagents' ghosts beside their villagers, in the depth-sorted layer. */
  readonly ghosts: Ghosts;
  private readonly terrain: TerrainLayer;
  private readonly atlas: TextureSource;
  private readonly atlasTextures = new Map<AtlasFrame, Texture>();
  private readonly frameTextures = new WeakMap<FrameRef, Texture>();
  private readonly imageSources = new WeakMap<ImageBitmap, TextureSource>();
  private readonly placed = new Map<string, PlacedFeature>();
  private readonly springs = new Map<string, Sprite>();
  private readonly ripples: Sprite[] = [];
  private readonly villagers = new Map<VillagerId, VillagerSprites>();
  private readonly animals = new Map<string, AnimalSprites>();
  private readonly pictureTextures = new Map<string, Texture>();
  /** Animated props by feature id, so they go when the feature does. */
  private readonly animated = new Map<string, AnimatedProp[]>();
  private readonly tallTrees = new TallTrees();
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
    this.waterShimmer = new WaterShimmer(state, {
      glint: art.sprites.effect('water_glint').map((frame) => this.atlasTexture(frame)),
      wave: art.sprites.effect('water_wave').map((frame) => this.atlasTexture(frame)),
    });
    this.effects.addChild(this.waterShimmer.container);
    const butterflySprites = new Container();
    this.butterflies = new ButterflyLayer(state, butterflySprites, BUTTERFLY_COLOURS.map((colour) =>
      art.sprites.effect(`butterfly_${colour}`).map((frame) => this.atlasTexture(frame))));
    this.editor = new EditorLayer({
      state,
      makeParts: (feature, around, artOrigin) => this.makeParts(feature, around, artOrigin).flatMap((part) => [
        { sprite: part.sprite, depth: part.layer === 'deck' ? -1 : part.depth },
        ...this.makeBuildingOverlays(part),
      ]),
    });
    const style = getComputedStyle(document.documentElement);
    this.background = style.getPropertyValue('--c-world').trim() || undefined;
    this.ghosts = new Ghosts(this.sorted, (frame) => this.frameTexture(frame), ON_TOP_DEPTH, {
      ink: style.getPropertyValue('--c-ink').trim(),
      paper: style.getPropertyValue('--c-paper').trim(),
    });
    const weatherArt = drawWeatherArt(style);
    this.sky = { width: 0, height: 0, zoom: 1, offsetX: 0, waterAt: (x, y) => this.waterAtScreen(x, y) };
    this.weather = new WeatherLayer(weatherArt.frames, style, this.sky);
    this.lamps = new LampLights(weatherArt.frames.glow);
    this.fires = new LampLights(weatherArt.frames.glow);
    this.targetRing = this.atlasSprite(MARKER_TARGET);
    this.targetRing.anchor.set(0.5, 0.5);
    this.targetRing.visible = false;
    this.world.addChild(this.terrain.container, this.effects, this.decks, this.dropOutline, this.targetRing, this.editor.ground, this.crops, this.shadows, butterflySprites, this.sorted, this.editor.above, this.markers);
    this.textureSprite.visible = false;
    this.searchMarkers = new SearchMarkers(getComputedStyle(document.documentElement));
    app.stage.addChild(this.textureSprite, this.weather.grade, this.lamps.container, this.fires.container, this.weather.overlay, this.searchMarkers.container);
    this.unsubscribe = state.subscribe({
      reset: () => this.rebuild(),
      tiles: (changed) => {
        this.waterShimmer.invalidate();
        this.butterflies.invalidate();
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

  readonly searchMarkers: SearchMarkers;

  /** The drawn body and its status markers, in world pixels. */
  searchAnchors(id: VillagerId): { head: Vec2; feet: Vec2 } | undefined {
    const sprites = this.villagers.get(id);
    if (!sprites?.body.visible) return undefined;
    const { body, shadow, sleep, old } = sprites;
    const headY = Math.min(
      body.y - VILLAGER_BODY.height,
      sleep.visible ? sleep.y - sleep.height : Infinity,
      old.visible ? old.y - old.height : Infinity,
    );
    return { head: { x: body.x, y: headY }, feet: { x: body.x, y: shadow.y } };
  }

  /** Adds and removes villager sprites so there is exactly one set per id. */
  syncVillagers(ids: readonly VillagerId[]): void {
    const wanted = new Set(ids);
    for (const [id, sprites] of this.villagers) {
      if (!wanted.has(id)) {
        sprites.body.destroy();
        sprites.shadow.destroy();
        sprites.bag?.destroy();
        sprites.cart?.destroy();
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

  seatDepth(featureId: string): number | undefined {
    const feature = this.placed.get(featureId);
    const depths = feature && [...feature.parts.map(({ base }) => base.z), ...feature.extras.map(({ node }) => node.zIndex)];
    return depths?.length ? Math.max(...depths) : undefined;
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
    const depth = drawing.onTop ? ON_TOP_DEPTH : drawing.sortKey ?? y;
    if (body.zIndex !== depth) body.zIndex = depth;
    const shadow = sprites.shadow;
    if (drawing.shadow && drawing.shadow !== sprites.shadowFrame) {
      sprites.shadowFrame = drawing.shadow;
      shadow.texture = this.frameTexture(drawing.shadow);
      shadow.anchor.set(drawing.shadow.footX / drawing.shadow.size, drawing.shadow.footY / drawing.shadow.size);
    }
    shadow.visible = drawing.shadow !== undefined;
    shadow.position.set(x, y);
    this.drawCargo(sprites, drawing, depth);
    // The "z" drifts up a pixel now and then; the clock sits beside it.
    sprites.sleep.visible = drawing.sleeping;
    sprites.sleep.position.set(x + 6, y - lift - 50 - (Math.floor(nowMs / 900) % 2));
    sprites.old.visible = drawing.old;
    sprites.old.position.set(x - 8, y - lift - 48);
  }

  private drawCargo(sprites: VillagerSprites, drawing: VillagerDrawing, depth: number): void {
    const bounds = this.viewBounds(this.viewportSize);
    const onScreen = (left: number, top: number, width: number, height: number): boolean =>
      left + width > bounds.left && left < bounds.right && top + height > bounds.top && top < bounds.bottom;
    if (sprites.bag) sprites.bag.visible = false;
    if (sprites.cart) sprites.cart.visible = false;
    if (drawing.frame === undefined) return;
    const bag = drawing.bag;
    const strip = this.art.sprites.frame('swag');
    if (bag && strip && onScreen(drawing.feet.x - 16, drawing.feet.y - 54, 32, 56) && onScreen(bag.x, bag.y, 12, 12)) {
      const sprite = sprites.bag ??= this.sorted.addChild(new Sprite());
      sprite.texture = this.pictureTexture({ sheet: strip, sx: (bag.level - 1) * 12, sy: bag.row * 12, w: 12, h: 12 });
      sprite.position.set(Math.round(bag.x), Math.round(bag.y));
      sprite.zIndex = depth - 0.1;
      sprite.visible = true;
    }
    const cart = drawing.cart;
    const frame = cart && this.art.sprites.strip('cart_loads')[cart.frame];
    if (cart && frame && onScreen(cart.x - 32, cart.y - 38, 64, 40)) {
      const sprite = sprites.cart ??= this.sorted.addChild(new Sprite());
      sprite.texture = this.atlasTexture(frame);
      sprite.anchor.set(cart.flip ? 44 / 64 : 20 / 64, 38 / 40);
      sprite.scale.x = cart.flip ? -1 : 1;
      sprite.position.set(Math.round(cart.x), Math.round(cart.y));
      sprite.zIndex = cart.y - 0.2;
      sprite.visible = true;
    }
  }

  /** Adds and removes animal sprites so there is exactly one set per id. */
  syncAnimals(ids: readonly string[]): void {
    const wanted = new Set(ids);
    for (const [id, sprites] of this.animals) {
      if (!wanted.has(id)) {
        sprites.body.destroy();
        sprites.shadow.destroy();
        this.animals.delete(id);
      }
    }
    for (const id of ids) {
      if (this.animals.has(id)) continue;
      const body = new Sprite();
      body.visible = false;
      const shadow = new Sprite();
      shadow.visible = false;
      this.shadows.addChild(shadow);
      this.sorted.addChild(body);
      this.animals.set(id, { body, shadow, picture: undefined, shadowPicture: undefined });
    }
  }

  drawAnimal(id: string, drawing: AnimalDrawing): void {
    const sprites = this.animals.get(id);
    if (!sprites) return;
    const { body, shadow } = sprites;
    if (!samePicture(drawing.picture, sprites.picture)) {
      sprites.picture = drawing.picture;
      if (drawing.picture) body.texture = this.pictureTexture(drawing.picture);
    }
    body.visible = drawing.picture !== undefined;
    const lift = drawing.lift ?? 0;
    body.position.set(drawing.left, drawing.top - lift);
    const depth = drawing.onTop ? ON_TOP_DEPTH : Math.round(drawing.sortKey);
    if (body.zIndex !== depth) body.zIndex = depth;
    if (!samePicture(drawing.shadow, sprites.shadowPicture)) {
      sprites.shadowPicture = drawing.shadow;
      if (drawing.shadow) shadow.texture = this.pictureTexture(drawing.shadow);
    }
    shadow.visible = drawing.shadow !== undefined;
    shadow.position.set(drawing.left, drawing.top);
  }

  /**
   * Updates the props, water and trees on screen and reports whether a visible tree is still fading.
   */
  animateProps(nowMs: number, viewport: { width: number; height: number }, deltaMs: number, weather: WeatherName, ambience: Ambience): boolean {
    const { left, top, right, bottom } = this.viewBounds(viewport);
    this.waterShimmer.update({ left, top, right, bottom }, nowMs, weather, ambience);
    this.butterflies.update(left, top, right, bottom, nowMs, deltaMs, weather, ambience.butterflies);
    const animate = ambience.animatedProps && !ambience.reducedMotion;
    const campfiresInUse = new Set<string>();
    for (const { action } of this.state.villagers()) {
      if (action?.actionId !== 'campfire' || !action.target) continue;
      const fire = this.state.featureAt(action.target.x, action.target.y);
      if (fire?.kind === 'campfire') campfiresInUse.add(fire.id);
    }
    const phase = this.state.dayPhase;
    for (const [id, props] of this.animated) {
      for (const prop of props) {
        if (prop.fire && prop.fire !== 'forge_fire') {
          prop.sprite.visible = campfireLit(weather, phase, campfiresInUse.has(id));
          if (!prop.sprite.visible) {
            this.fires.setGlow(id, 0);
            continue;
          }
        }
        if (!prop.fire && !animate && prop.shown === 0) continue;
        const { sprite } = prop;
        const x = sprite.x - sprite.anchor.x * sprite.texture.width;
        const y = sprite.y - sprite.anchor.y * sprite.texture.height;
        if (x > right || y > bottom || x + sprite.texture.width < left || y + sprite.texture.height < top) continue;
        const index = prop.fire ? fireFrame(ambience, prop.textures.length, prop.frameMs, nowMs, prop.phase ?? 0) : !animate ? 0 : prop.phase === undefined
          ? Math.floor(Math.max(0, nowMs) / prop.frameMs) % prop.textures.length
          : animationFrame({ frames: prop.textures.length, frameMs: prop.frameMs }, nowMs + prop.phase * prop.frameMs);
        if (prop.fire === 'forge_fire' || prop.fire === 'campfire_flame') {
          this.fires.setGlow(id, fireGlow(ambience, index, phase, prop.fire === 'forge_fire'));
        }
        if (index !== prop.shown) {
          prop.shown = index;
          sprite.texture = prop.textures[index] as Texture;
        }
      }
    }
    this.fires.setLevel(1);
    return this.tallTrees.update({ left, top, right, bottom }, () => this.villagerFeet(), this.lift?.featureId, nowMs, deltaMs, weather, ambience);
  }

  /** Moves and draws the subagents' ghosts on local time; those of villagers off screen are skipped. */
  drawGhosts(nowMs: number, viewport: { width: number; height: number }, deltaMs: number, reducedMotion: boolean): void {
    this.ghosts.update(this.viewBounds(viewport), nowMs, deltaMs, reducedMotion);
  }

  /** The part of the world on screen, in world pixels, as of the last `applyCamera`. */
  private viewBounds(viewport: { width: number; height: number }): { left: number; top: number; right: number; bottom: number } {
    const left = -this.camX / this.camZoom;
    const top = -this.camY / this.camZoom;
    return { left, top, right: left + viewport.width / this.camZoom, bottom: top + viewport.height / this.camZoom };
  }

  private villagerFeet(): Vec2[] {
    const feet: Vec2[] = [];
    for (const { body } of this.villagers.values()) {
      if (body.visible && body.zIndex !== ON_TOP_DEPTH) feet.push(body.position);
    }
    return feet;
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

  /** Rings the ground at a villager's feet, the one a carried villager would share context with; undefined hides it. */
  showTargetRing(feet: Vec2 | undefined): void {
    this.targetRing.visible = feet !== undefined;
    if (feet) this.targetRing.position.set(Math.round(feet.x), Math.round(feet.y));
  }

  /** The mouse cursor over the village: grab over a villager, grabbing while carrying one, a cross while placing. */
  setCursor(cursor: '' | 'grab' | 'grabbing' | 'crosshair' | 'pointer'): void {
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
      for (const { sprite, frame, clickable, hitOverlays } of placed.parts) {
        if (!clickable || (best && sprite.zIndex <= best.depth)) continue;
        const left = sprite.x - sprite.anchor.x * frame.w;
        const top = sprite.y - sprite.anchor.y * frame.h;
        if (point.x < left || point.y < top || point.x >= left + frame.w || point.y >= top + frame.h) continue;
        // An overlay is part of the building's picture only within the base frame.
        if (this.art.sprites.opaqueAt(frame, point.x - left, point.y - top) || hitOverlays?.some((overlay) => {
          const { x, y, width: w, height: h } = overlay.texture.frame;
          return this.art.sprites.opaqueAt({ x, y, w, h }, point.x - overlay.x, point.y - overlay.y);
        })) {
          best = { feature: placed.feature, depth: sprite.zIndex };
        }
      }
    }
    return best?.feature;
  }

  applyCamera(camera: Camera): void {
    const zoom = camera.zoom;
    this.camX = camera.originX;
    this.camY = camera.originY;
    this.camZoom = zoom;
    this.sky.zoom = zoom;
    this.sky.offsetX = this.camX;
    this.lamps.container.scale.set(zoom);
    this.lamps.container.position.set(this.camX, this.camY);
    this.fires.container.scale.set(zoom);
    this.fires.container.position.set(this.camX, this.camY);
    const resolution = drawingResolution(zoom, this.camX, this.camY, globalThis.devicePixelRatio || 1);
    if (this.app.renderer.resolution !== resolution) this.app.renderer.resolution = resolution;
    const whole = Math.max(1, Math.ceil(zoom - WHOLE_EPSILON));
    if (Math.abs(zoom - whole) < WHOLE_EPSILON) {
      this.drawnViaTexture = false;
      this.releaseTexture();
      this.world.scale.set(whole);
      this.world.position.set(this.camX, this.camY);
      return;
    }
    // Drawn at the whole scale above, then shown smaller by `factor`: the world sits where it would
    // at that scale, so its position is divided by the same factor.
    const factor = zoom / whole;
    this.ensureTexture(whole);
    this.drawnViaTexture = true;
    this.textureSprite.visible = true;
    this.textureSprite.scale.set(factor);
    this.world.scale.set(whole);
    this.world.position.set(this.camX / factor, this.camY / factor);
  }

  /** The sky for this frame: weather and time of day, eased and drawn by the weather layer. */
  drawSky(deltaMs: number, weather: WeatherName, phase: DayPhaseName, ambience: Ambience): void {
    this.sky.width = this.app.screen.width;
    this.sky.height = this.app.screen.height;
    this.weather.update(deltaMs, weather, phase, ambience);
    this.lamps.setLevel(this.weather.lampLevel);
  }

  render(): void {
    const renderer = this.app.renderer;
    if (this.drawnViaTexture && this.texture) {
      renderer.render({ container: this.world, target: this.texture, clear: true, ...(this.background ? { clearColor: this.background } : {}) });
      renderer.render({ container: this.app.stage, clear: true });
    } else {
      renderer.render({ container: this.world, clear: true });
      renderer.render({ container: this.app.stage, clear: false });
    }
  }

  /**
   * The render texture for a whole scale: big enough that the part shown at the smallest zoom of
   * that scale still fits, so it is made again only when the window or the whole scale changes,
   * never while the zoom moves between.
   */
  private ensureTexture(whole: number): void {
    const { width, height } = this.app.screen;
    const resolution = this.app.renderer.resolution;
    const limit = Math.floor(MAX_TEXTURE_PX / resolution);
    const growth = whole / Math.max(whole - 1, MIN_ZOOM);
    const w = Math.min(limit, Math.ceil(width * growth));
    const h = Math.min(limit, Math.ceil(height * growth));
    if (this.texture && w === this.textureWidth && h === this.textureHeight) return;
    const old = this.texture;
    this.texture = RenderTexture.create({ width: w, height: h, resolution, scaleMode: 'linear' });
    this.textureWidth = w;
    this.textureHeight = h;
    this.textureSprite.texture = this.texture;
    old?.destroy(true);
  }

  private releaseTexture(): void {
    this.textureSprite.visible = false;
    this.textureSprite.texture = Texture.EMPTY;
    this.texture?.destroy(true);
    this.texture = undefined;
  }

  /** Whether the ground under a screen point is water, for rain that rings on ponds. */
  private waterAtScreen(x: number, y: number): boolean {
    const tx = Math.floor((x - this.camX) / this.camZoom / TILE_PX);
    const ty = Math.floor((y - this.camY) / this.camZoom / TILE_PX);
    return this.state.waterAt(tx, ty) >= 1;
  }

  destroy(): void {
    this.unsubscribe();
    this.editor.destroy();
    this.terrain.destroy();
    this.world.destroy({ children: true, texture: true, textureSource: true });
    this.releaseTexture();
    this.app.destroy(true, { children: true, texture: true, textureSource: true });
  }

  private rebuild(): void {
    this.waterShimmer.invalidate();
    this.butterflies.invalidate();
    const state = this.state;
    this.terrain.build({ width: state.width, height: state.height, ground: (x, y) => state.groundAt(x, y), depth: (x, y) => state.waterAt(x, y) });
    for (const id of [...this.placed.keys()]) this.removeFeature(id);
    for (const spring of this.springs.values()) spring.destroy();
    this.springs.clear();
    this.animated.clear();
    for (const feature of state.features()) this.addFeature(feature);
  }

  /** The feature at a tile changed (or moved, or grew): redraw it and whatever looks at it. */
  private changeFeature(before: WorldFeature | undefined, after: WorldFeature | undefined): void {
    this.waterShimmer.invalidate();
    this.butterflies.invalidate();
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
      for (const shadow of old.shadows) shadow.sprite.destroy();
      for (const extra of old.extras) extra.node.destroy();
      this.placed.delete(id);
    }
    this.springs.get(id)?.destroy();
    this.springs.delete(id);
    this.animated.delete(id);
    this.tallTrees.remove(id);
    this.lamps.remove(id);
    this.fires.remove(id);
  }

  private surroundings(): Surroundings {
    const state = this.state;
    return {
      kindAt: (x, y) => (state.inBounds(x, y) ? (state.featureAt(x, y)?.kind ?? null) : null),
      idAt: (x, y) => (state.inBounds(x, y) ? (state.featureAt(x, y)?.id ?? null) : null),
      waterAt: (x, y) => state.waterAt(x, y),
      damGroupAt: (x, y) => state.inBounds(x, y) ? state.featureAt(x, y)?.damGroup : undefined,
    };
  }

  private addFeature(feature: WorldFeature): void {
    const { x, y } = feature;
    if (feature.kind === 'lamp_post') this.lamps.add(feature.id, x * TILE_PX + TILE_PX / 2, y * TILE_PX + TILE_PX - LAMP_LIGHT_HEIGHT);
    const art = featureArt(this.art.manifest, this.art.theme, feature.kind, x, y, feature.variant);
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
    const shadows: { sprite: Sprite; base: Base }[] = [];
    for (const made of this.makeParts(feature, this.surroundings())) {
      const { sprite } = made;
      const overlays = made.layer === 'sorted' && feature.site === undefined ? this.makeBuildingOverlays(made) : [];
      if (made.layer === 'deck') {
        this.decks.addChild(sprite);
      } else {
        sprite.zIndex = made.depth;
        const layer = this.state.kind(feature.kind)?.tags.includes('crop') ? this.crops : this.sorted;
        layer.addChild(sprite);
        const strip = this.art.sprites.strip(made.artId);
        if (strip.length > 1) {
          const list = this.animated.get(feature.id) ?? [];
          list.push({ sprite, textures: strip.map((f) => this.atlasTexture(f)), frameMs: made.definition.frameMs ?? 160, shown: 0 });
          this.animated.set(feature.id, list);
        }
        if (made.definition.kind === 'tree' && made.frame.h >= 64) {
          this.tallTrees.add(feature.id, sprite, made.depth, made.tileX, made.tileY);
        }
        for (const overlay of overlays) {
          const { sprite, depth, frames, first, animation } = overlay;
          sprite.zIndex = depth;
          this.sorted.addChild(sprite);
          parts.push({ sprite, frame: first, clickable: false, base: { x: sprite.x, y: sprite.y, z: depth } });
          if (animation.id === 'forge_fire' || animation.id === 'campfire_flame') {
            const forge = animation.id === 'forge_fire';
            this.fires.add(feature.id, sprite.x + first.w / 2, sprite.y + first.h + (forge ? 10 : 1), forge ? 0.7 : 0.95, forge ? 0.7 : 0.6);
            this.fires.setGlow(feature.id, 0);
          }
          const list = this.animated.get(feature.id) ?? [];
          list.push({
            sprite,
            textures: frames.map((frame) => this.atlasTexture(frame)),
            frameMs: animation.frameMs,
            phase: animationPhase(feature.id, animation.id, frames.length),
            ...(animation.id === 'forge_fire' || animation.id === 'campfire_flame' || animation.id === 'campfire_smoke' ? { fire: animation.id } : {}),
            shown: 0,
          });
          this.animated.set(feature.id, list);
        }
        const shadowId = treeShadowId(made.definition, this.art.theme);
        const shadowFrame = shadowId ? this.art.sprites.frame(shadowId) : undefined;
        const shadowDef = shadowId ? this.art.manifest.features[shadowId] : undefined;
        if (shadowFrame && shadowDef) {
          const shadow = this.placeSprite(shadowFrame, shadowDef, made.tileX, made.tileY);
          this.shadows.addChild(shadow);
          shadows.push({ sprite: shadow, base: { x: shadow.x, y: shadow.y, z: 0 } });
        }
      }
      parts.push({
        sprite,
        frame: made.frame,
        clickable: made.clickable,
        ...(overlays.length > 0 ? { hitOverlays: overlays.map((overlay) => overlay.sprite) } : {}),
        base: { x: sprite.x, y: sprite.y, z: sprite.zIndex },
      });
    }
    // A custom kind has no art; the library may not have its picture yet either. Both show a placeholder block.
    const extras = parts.length === 0 && (feature.kind.startsWith('custom:') || feature.kind === 'library') && feature.site === undefined ? [this.placeholder(feature)] : [];
    const placed: PlacedFeature = { feature, parts, shadows, extras };
    this.placed.set(feature.id, placed);
    // A feature rebuilt while the hand holds it (a neighbour changed) stays in the hand; one that moved has been put down.
    const lift = this.lift;
    if (lift?.featureId === feature.id) {
      if (lift.originX === feature.x && lift.originY === feature.y) {
        this.tallTrees.lift(feature.id);
        this.applyLift(placed, lift);
      } else this.lift = undefined;
    }
  }

  /** The sprites of a feature, made but not added to a layer: the village adds them, the editor's ghost adds its own. */
  private makeParts(feature: WorldFeature, around: Surroundings, artOrigin?: { x: number; y: number }): MadePart[] {
    const made: MadePart[] = [];
    const plans = featureParts(this.art.manifest, this.art.theme, feature, around, artOrigin);
    const seat = plans.length === 0 && this.state.kind(feature.kind)?.tags.includes('seat');
    for (const plan of seat ? seatFallbackParts(this.art.manifest, feature) : plans) {
      const frame = feature.kind === 'cart' && feature.cartFrame !== undefined
        ? this.art.sprites.strip('cart_loads')[feature.cartFrame] ?? this.art.sprites.frame(plan.id)
        : this.art.sprites.frame(plan.id);
      if (!frame) continue;
      const sprite = this.placeSprite(frame, plan.definition, plan.tileX, plan.tileY);
      const depth = plan.groundLevel ? plan.tileY * TILE_PX : spriteDepth(plan.definition, frame, plan.tileY);
      made.push({ sprite, frame, definition: plan.definition, layer: plan.layer, depth, clickable: plan.layer === 'sorted', tileX: plan.tileX, tileY: plan.tileY, artId: plan.id });
    }
    return made;
  }

  /** Makes frame-zero overlays for both the placed building and the editor ghost. */
  private makeBuildingOverlays(part: MadePart) {
    const animations = part.definition.animations;
    if (!animations?.length) return [];
    const left = part.sprite.x - part.sprite.anchor.x * part.frame.w;
    const top = part.sprite.y - part.sprite.anchor.y * part.frame.h;
    return animations.flatMap((animation, index) => {
      const frames = this.art.sprites.buildingStrip(part.artId, animation.id);
      const first = frames[0];
      if (!first) return [];
      const sprite = new Sprite(this.atlasTexture(first));
      sprite.position.set(left + animation.offset[0], top + animation.offset[1]);
      return [{ sprite, depth: part.depth + 0.01 * (index + 1), frames, first, animation }];
    });
  }

  /**
   * A neutral tile for a feature with no art yet, over its whole footprint, so what the user placed
   * can be seen, picked up and removed. It is a plain slot-coloured block in the theme's colours.
   */
  private placeholder(feature: WorldFeature): PlacedExtra {
    const colours = (this.placeholderColours ??= (() => {
      const style = getComputedStyle(document.documentElement);
      const get = (name: string): string => style.getPropertyValue(name).trim();
      return { face: get('--c-slot'), light: get('--c-slot-hi'), dark: get('--c-slot-lo'), edge: get('--c-ink') };
    })());
    const w = (feature.w ?? 1) * TILE_PX;
    const h = (feature.h ?? 1) * TILE_PX;
    const x = feature.x * TILE_PX;
    const y = feature.y * TILE_PX;
    const g = new Graphics();
    g.rect(x + 1, y + 1, w - 2, h - 2).fill({ color: colours.edge });
    g.rect(x + 2, y + 2, w - 4, h - 4).fill({ color: colours.face });
    g.rect(x + 2, y + 2, w - 4, 2).rect(x + 2, y + 2, 2, h - 4).fill({ color: colours.light });
    g.rect(x + 2, y + h - 4, w - 4, 2).rect(x + w - 4, y + 2, 2, h - 4).fill({ color: colours.dark });
    // A pixel question mark in the middle, five by seven pixels at twice the size.
    const mark = ['01110', '10001', '00010', '00100', '00100', '00000', '00100'];
    const px = 2;
    const left = x + Math.floor((w - 5 * px) / 2);
    const top = y + Math.floor((h - 7 * px) / 2);
    mark.forEach((row, ry) => [...row].forEach((on, rx) => on === '1' && g.rect(left + rx * px, top + ry * px, px, px)));
    g.fill({ color: colours.light });
    g.zIndex = y + h;
    this.sorted.addChild(g);
    return { node: g, base: { x: 0, y: 0, z: y + h } };
  }

  /**
   * Raises a feature off the map, shifted by a pixel offset and lifted into the air, drawn in
   * front of everything; undefined puts it down where it stands. The editor calls it every frame
   * while a feature is carried.
   */
  liftFeature(lift: Lift | undefined): void {
    const previous = this.lift;
    if (previous && previous.featureId !== lift?.featureId) {
      const placed = this.placed.get(previous.featureId);
      if (placed) this.applyLift(placed, undefined);
    }
    this.lift = lift;
    const placed = lift ? this.placed.get(lift.featureId) : undefined;
    if (placed && lift) {
      if (previous?.featureId !== lift.featureId) this.tallTrees.lift(lift.featureId);
      this.applyLift(placed, lift);
    }
  }

  private applyLift(placed: PlacedFeature, lift: Lift | undefined): void {
    const dx = lift?.dx ?? 0;
    const dy = lift?.dy ?? 0;
    const height = lift?.height ?? 0;
    const front = lift ? ON_TOP_DEPTH : 0;
    for (const { sprite, base } of placed.parts) {
      sprite.position.set(base.x + dx, base.y + dy - height);
      sprite.zIndex = base.z + front;
    }
    // Its tree shadow stays on the ground, so it moves along but not up.
    for (const { sprite, base } of placed.shadows) sprite.position.set(base.x + dx, base.y + dy);
    for (const { node, base } of placed.extras) {
      node.position.set(dx, dy - height);
      node.zIndex = base.z + front;
    }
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

  private pictureTexture(picture: AnimalPicture): Texture {
    const key = `${picture.sheet.x},${picture.sheet.y}|${picture.sx},${picture.sy}|${picture.w}x${picture.h}`;
    let texture = this.pictureTextures.get(key);
    if (!texture) {
      texture = new Texture({ source: this.atlas, frame: new Rectangle(picture.sheet.x + picture.sx, picture.sheet.y + picture.sy, picture.w, picture.h) });
      this.pictureTextures.set(key, texture);
    }
    return texture;
  }

  private frameTexture(frame: FrameRef): Texture {
    let texture = this.frameTextures.get(frame);
    if (!texture) {
      let source = this.imageSources.get(frame.image);
      if (!source) {
        source = TextureSource.from(frame.image);
        source.scaleMode = 'nearest';
        this.imageSources.set(frame.image, source);
      }
      texture = new Texture({ source, frame: new Rectangle(frame.x, frame.y, frame.size, frame.size) });
      this.frameTextures.set(frame, texture);
    }
    return texture;
  }
}

function samePicture(a: AnimalPicture | undefined, b: AnimalPicture | undefined): boolean {
  return a === b || (a !== undefined && b !== undefined && a.sheet === b.sheet && a.sx === b.sx && a.sy === b.sy && a.w === b.w && a.h === b.h);
}

/** Depth of a sprite: where it meets the ground (`top + sortY`, per the manifest). */
function spriteDepth(definition: SpriteDefinition, frame: AtlasFrame, tileY: number): number {
  const ay = definition.anchor?.[1] ?? frame.h;
  const top = tileY * TILE_PX + TILE_PX - ay;
  return top + (definition.sortY ?? ay);
}
