import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import type { FrameRef } from '../art/look-composer.js';
import type { VillagerId } from '@agent-village/protocol';
import {
  APPEAR_MS,
  GHOST_ALPHA,
  MAX_DRAWN_GHOSTS,
  appearPose,
  bobOffset,
  drawnGhosts,
  ghostDepth,
  mergePose,
  wanderOffset,
  type GhostPose,
  type WanderOffset,
} from '../game/ghost-motion.js';
import { TILE_PX, type Vec2 } from '../game/world-geometry.js';
import type { ViewBounds } from './tall-trees.js';

/** The villager a set of ghosts follows, as drawn this frame. */
export interface GhostOwner {
  readonly feet: Vec2;
  /** Pixels the villager is raised (while carried); its ghosts rise with it. */
  readonly lift: number;
  /** Drawn in front of everything (while carried); so are its ghosts. */
  readonly onTop: boolean;
}

/** A ghost under the pointer, and where its head is for placing a card over it. */
export interface GhostHit {
  readonly villagerId: VillagerId;
  readonly subagentId: string;
  readonly head: Vec2;
}

interface Ghost {
  readonly container: Container;
  readonly sprite: Sprite;
  readonly seed: number;
  direction: WanderOffset['direction'];
  badge: Graphics | undefined;
  badgeCount: number;
  phase: 'appearing' | 'following' | 'merging';
  since: number;
  /** Where the hop into the villager starts. */
  from: Vec2;
  /** Feet and size as last drawn, for hit testing; undefined while hidden or merging. */
  shown: { readonly x: number; readonly y: number; readonly scale: number } | undefined;
}

interface Follower {
  feet: Vec2;
  lift: number;
  onTop: boolean;
  running: readonly string[];
  /** Told about this frame; a villager no longer drawn loses its ghosts. */
  followed: boolean;
  inView: boolean;
  readonly ghosts: Map<string, Ghost>;
}

const GHOST_SIZE = 16;
const HIT_PADDING = 3;
/** The hop lands this far up the villager's body from its feet. */
const CHEST_PX = 14;
/** Ghosts of a villager this far outside the view (in world pixels) are not drawn or moved. */
const CULL_MARGIN = 2 * TILE_PX;

/** 3 by 5 pixel glyphs for the "+N" badge. */
const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  '+': ['000', '010', '111', '010', '000'],
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '001', '001'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
};

function ghostSeed(id: string): number {
  let seed = 2166136261;
  for (let index = 0; index < id.length; index++) seed = Math.imul(seed ^ id.charCodeAt(index), 16777619);
  return seed >>> 0;
}

/** Subagents' ghosts live in the same depth-sorted layer as their villagers. */
export class Ghosts {
  private readonly followers = new Map<VillagerId, Follower>();
  private animating = false;
  private textures: readonly Texture[] = [];
  private frameMs = 220;

  constructor(
    private readonly layer: Container,
    _villagerTexture: (frame: FrameRef) => Texture,
    /** The depth of a carried villager, which its ghosts sort around. */
    private readonly topDepth: number,
    private readonly colours: { readonly ink: string; readonly paper: string },
  ) {}

  useStrip(textures: readonly Texture[], frameMs: number): void {
    this.textures = textures;
    this.frameMs = frameMs;
  }

  /** True while a ghost is appearing or hopping in, when the view needs smooth frames. */
  get isAnimating(): boolean {
    return this.animating;
  }

  /** Whether a villager still has ghosts on the way (some may be hopping back in). */
  isFollowing(villagerId: VillagerId): boolean {
    return this.followers.has(villagerId);
  }

  /**
   * Tells the ghosts where their villager is and which subagents it is running, oldest first.
   * Call for every drawn villager each frame; it costs a map lookup for one with no ghosts.
   */
  follow(villagerId: VillagerId, running: readonly string[], owner: GhostOwner): void {
    let follower = this.followers.get(villagerId);
    if (!follower) {
      if (running.length === 0) return;
      follower = { feet: owner.feet, lift: 0, onTop: false, running, followed: true, inView: false, ghosts: new Map() };
      this.followers.set(villagerId, follower);
    }
    follower.feet = owner.feet;
    follower.lift = owner.lift;
    follower.onTop = owner.onTop;
    follower.running = running;
    follower.followed = true;
  }

  /** Moves and draws every ghost for this frame. Ghosts of villagers off screen are skipped. */
  update(view: ViewBounds, nowMs: number, _deltaMs: number, reducedMotion: boolean): void {
    this.animating = false;
    for (const [villagerId, follower] of this.followers) {
      if (!follower.followed) {
        for (const ghost of follower.ghosts.values()) ghost.container.destroy({ children: true });
        this.followers.delete(villagerId);
        continue;
      }
      follower.followed = false;
      const { feet } = follower;
      if (feet.x < view.left - CULL_MARGIN || feet.x > view.right + CULL_MARGIN || feet.y < view.top - CULL_MARGIN || feet.y > view.bottom + CULL_MARGIN) {
        if (follower.inView) this.hide(follower);
        follower.inView = false;
        if (follower.running.length === 0) {
          for (const ghost of follower.ghosts.values()) ghost.container.destroy({ children: true });
          this.followers.delete(villagerId);
        }
        continue;
      }
      follower.inView = true;
      const { drawn, extra } = drawnGhosts(follower.running);
      for (const [id, ghost] of follower.ghosts) {
        if (drawn.includes(id) || ghost.phase === 'merging') continue;
        if (reducedMotion || !ghost.shown) {
          this.remove(follower, id, ghost);
        } else {
          ghost.phase = 'merging';
          ghost.since = nowMs;
          ghost.from = { x: ghost.shown.x, y: ghost.shown.y + follower.lift };
          ghost.shown = undefined;
        }
      }
      for (const id of drawn) {
        if (!follower.ghosts.has(id)) follower.ghosts.set(id, this.create(id, feet, nowMs, reducedMotion));
      }
      if (follower.ghosts.size === 0) {
        if (follower.running.length === 0) this.followers.delete(villagerId);
        continue;
      }
      const chest = { x: feet.x, y: feet.y - CHEST_PX };
      for (const [id, ghost] of follower.ghosts) {
        const slot = drawn.indexOf(id);
        let pose: GhostPose | undefined;
        if (ghost.phase === 'merging') {
          pose = mergePose(ghost.from, chest, nowMs - ghost.since, reducedMotion);
          if (!pose) {
            this.remove(follower, id, ghost);
            continue;
          }
          this.animating = true;
        } else {
          const elapsed = nowMs - ghost.since;
          const offset = wanderOffset(ghost.seed, elapsed - APPEAR_MS, reducedMotion);
          const target = { x: feet.x + offset.x, y: feet.y + offset.y };
          ghost.direction = offset.direction;
          if (ghost.phase === 'appearing' && elapsed >= APPEAR_MS) ghost.phase = 'following';
          if (ghost.phase === 'appearing') {
            this.animating = true;
            const raised = { x: target.x, y: target.y - bobOffset(nowMs, ghost.seed, reducedMotion) };
            pose = appearPose(chest, raised, elapsed, reducedMotion);
          } else {
            pose = { ...target, scale: 1, alpha: 1 };
          }
        }
        this.draw(follower, ghost, pose, nowMs, reducedMotion, slot === MAX_DRAWN_GHOSTS - 1 ? extra : 0);
      }
    }
  }

  /** The front-most ghost under a world point. Ghosts hopping in cannot be hovered. */
  ghostAt(point: Vec2): GhostHit | undefined {
    let best: (GhostHit & { readonly depth: number }) | undefined;
    for (const [villagerId, follower] of this.followers) {
      if (!follower.inView) continue;
      for (const [subagentId, ghost] of follower.ghosts) {
        const shown = ghost.shown;
        if (!shown || (best && ghost.container.zIndex <= best.depth)) continue;
        const halfWidth = GHOST_SIZE * shown.scale / 2 + HIT_PADDING;
        const top = shown.y - GHOST_SIZE * shown.scale;
        if (point.x < shown.x - halfWidth || point.x > shown.x + halfWidth || point.y < top - HIT_PADDING || point.y > shown.y + HIT_PADDING) continue;
        best = { villagerId, subagentId, head: { x: shown.x, y: top }, depth: ghost.container.zIndex };
      }
    }
    return best ? { villagerId: best.villagerId, subagentId: best.subagentId, head: best.head } : undefined;
  }

  private create(id: string, feet: Vec2, nowMs: number, reducedMotion: boolean): Ghost {
    const sprite = new Sprite();
    sprite.anchor.set(0.5, 1);
    const container = new Container();
    container.addChild(sprite);
    container.visible = false;
    this.layer.addChild(container);
    return {
      container,
      sprite,
      seed: ghostSeed(id),
      direction: 'right',
      badge: undefined,
      badgeCount: 0,
      phase: reducedMotion ? 'following' : 'appearing',
      since: nowMs,
      from: feet,
      shown: undefined,
    };
  }

  private draw(follower: Follower, ghost: Ghost, pose: GhostPose, nowMs: number, reducedMotion: boolean, badgeCount: number): void {
    const { container, sprite, seed } = ghost;
    const phaseMs = seed % (this.frameMs * Math.max(1, this.textures.length));
    const frame = reducedMotion || this.textures.length === 0 ? 0 : Math.floor((nowMs + phaseMs) / this.frameMs) % this.textures.length;
    sprite.texture = this.textures[frame] ?? Texture.EMPTY;
    container.visible = this.textures.length > 0;
    const merging = ghost.phase === 'merging';
    const float = ghost.phase === 'following' ? bobOffset(nowMs, seed, reducedMotion) : 0;
    const x = Math.round(pose.x);
    const y = Math.round(pose.y) - follower.lift;
    container.position.set(x, y);
    sprite.position.set(0, -float);
    sprite.scale.set(ghost.direction === 'left' ? -pose.scale : pose.scale, pose.scale);
    sprite.alpha = GHOST_ALPHA * pose.alpha;
    // Wandering or hopping in, a ghost is drawn in front of its villager.
    const z = follower.onTop ? this.topDepth + 0.5 : ghostDepth(follower.feet.y);
    if (container.zIndex !== z) container.zIndex = z;
    ghost.shown = merging || !container.visible ? undefined : { x, y: y - float, scale: pose.scale };
    this.drawBadge(ghost, badgeCount, -float - Math.round(GHOST_SIZE * pose.scale));
  }

  /** A small dark "+N" tag at the ghost's shoulder, redrawn only when N changes. */
  private drawBadge(ghost: Ghost, count: number, top: number): void {
    if (count === 0) {
      if (ghost.badge) ghost.badge.visible = false;
      return;
    }
    const badge = ghost.badge ?? ghost.container.addChild(new Graphics());
    ghost.badge = badge;
    if (ghost.badgeCount !== count) {
      ghost.badgeCount = count;
      const text = `+${Math.min(count, 99)}`;
      badge.clear();
      badge.rect(0, 0, text.length * 4 + 3, 9).fill({ color: this.colours.ink });
      [...text].forEach((char, index) => {
        (GLYPHS[char] ?? []).forEach((row, ry) => [...row].forEach((on, rx) => on === '1' && badge.rect(2 + index * 4 + rx, 2 + ry, 1, 1)));
      });
      badge.fill({ color: this.colours.paper });
    }
    badge.visible = true;
    badge.position.set(4, top);
  }

  private hide(follower: Follower): void {
    for (const [id, ghost] of follower.ghosts) {
      if (ghost.phase === 'merging') {
        this.remove(follower, id, ghost);
        continue;
      }
      ghost.container.visible = false;
      ghost.shown = undefined;
      ghost.phase = 'following';
    }
  }

  private remove(follower: Follower, id: string, ghost: Ghost): void {
    ghost.container.destroy({ children: true });
    follower.ghosts.delete(id);
  }
}
